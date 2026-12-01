"""Private bounded uploads and purpose-checked associations; no filesystem paths in responses."""
from pathlib import Path
from hashlib import sha256
import re
import ulid
from fastapi import HTTPException, UploadFile
from sqlalchemy import select, delete, update, false
from src.core.config import settings
from src.journey.models import JourneyState
from src.journey.policy import enabled
from src.phase2.models import AssetModel, EventImageModel, RegistrationDocumentModel
from src.events.models import EventModel
from src.registrations.models import RegistrationModel
from src.users.models import UserModel

MAX_BYTES=8*1024*1024
def directory(): return Path(settings.PRIVATE_UPLOAD_DIR).resolve()
def summary(asset):
    return {'id':asset.id,'name':asset.name,'mime_type':asset.mime_type,'size':asset.size,
            'purpose':asset.purpose,'url':f'/api/v2/files/{asset.id}/content'}
def sniff(data):
    if data.startswith(b'\x89PNG\r\n\x1a\n'):return 'image/png','png'
    if data.startswith(b'\xff\xd8\xff'):return 'image/jpeg','jpg'
    if data.startswith((b'GIF87a',b'GIF89a')):return 'image/gif','gif'
    if data.startswith(b'RIFF') and data[8:12]==b'WEBP':return 'image/webp','webp'
    if data.startswith(b'%PDF-'):return 'application/pdf','pdf'
    raise HTTPException(422,'Unsupported or mismatched file content.')

async def read_upload(file:UploadFile,purpose):
    if purpose not in {'event_image','supporting_document'}:raise HTTPException(422,'Invalid file purpose.')
    name=file.filename or ''
    if not name or len(name)>160 or '/' in name or '\\' in name or any(ord(c)<32 for c in name):raise HTTPException(422,'Invalid file name.')
    chunks=[]; size=0
    try:
        while chunk:=await file.read(65536):
            size+=len(chunk)
            if size>MAX_BYTES:raise HTTPException(413,'File exceeds8MiB.')
            chunks.append(chunk)
    finally:await file.close()
    data=b''.join(chunks); mime,extension=sniff(data)
    accepted_extensions={'jpg','jpeg'} if extension=='jpg' else {extension}
    if name.rsplit('.',1)[-1].lower() not in accepted_extensions or file.content_type!=mime:raise HTTPException(422,'File extension, MIME and content must agree.')
    if purpose=='event_image' and not mime.startswith('image/'):raise HTTPException(422,'Event image purpose requires an image.')
    return name, mime, extension, data

def upload_receipt_key(owner_id, operation_id):
    return f'upload_receipt:{owner_id}:{operation_id}'


async def upload_receipt(db, owner_id, operation_id):
    receipt = await db.get(JourneyState, upload_receipt_key(owner_id, operation_id))
    asset = await db.get(AssetModel, receipt.data['file_id']) if receipt else None
    if asset is None or asset.owner_id != owner_id:
        raise HTTPException(404, 'Upload receipt not found.')
    return summary(asset)


async def upload(db,user,file:UploadFile,purpose,operation_id=None):
    name, mime, extension, data = await read_upload(file, purpose)
    size = len(data)
    if operation_id is not None:
        owner_id = user.id
        receipt_key = upload_receipt_key(owner_id, operation_id)
        if db.get_bind().dialect.name == 'sqlite':
            # SQLite ignores FOR UPDATE. Acquire its write lock without changing any rows.
            await db.execute(update(JourneyState).where(false()).values(key=JourneyState.key))
        else:
            owner = await db.scalar(select(UserModel.id).where(UserModel.id == owner_id).with_for_update())
            if owner is None:
                raise HTTPException(401, 'Authentication required.')
        await enabled(db, owner_id)
        receipt = await db.get(JourneyState, receipt_key, populate_existing=True)
        payload = {'content_sha256': sha256(data).hexdigest(), 'name': name, 'mime_type': mime, 'purpose': purpose}
        if receipt is not None:
            if receipt.data['payload'] != payload:
                raise HTTPException(409, 'Upload operation already used for a different file.')
            return await upload_receipt(db, owner_id, operation_id)

    file_id=str(ulid.ULID()); key=file_id+'.'+extension
    root=directory(); root.mkdir(parents=True,exist_ok=True); path=root/key
    assert path.resolve().is_relative_to(root)
    created = False
    try:
        with path.open('xb') as output:
            created = True
            output.write(data)
        asset = AssetModel(id=file_id, owner_id=user.id, purpose=purpose, name=name,
                           mime_type=mime, size=size, storage_key=key)
        db.add(asset)
        if operation_id is not None:
            db.add(JourneyState(key=receipt_key, kind='upload_receipt',
                                data={'file_id': file_id, 'payload': payload}))
        await db.flush()
        result = summary(asset)
    except BaseException:
        await db.rollback()
        if created:
            path.unlink(missing_ok=True)
        raise
    # A failed commit acknowledgement can leave committed rows. Keep their file
    # available for receipt lookup and let the request dependency release the session.
    await db.commit()
    return result

async def validate(db,ids,actor_id,purpose,offline_scope=None):
    if len(ids)>3 or len(set(ids))!=len(ids):raise HTTPException(422,'Use at most3 distinct file IDs.')
    result=[]
    for file_id in ids:
        if not re.fullmatch(r'[0-9A-HJKMNP-TV-Z]{26}',file_id):raise HTTPException(422,'Invalid file identifier.')
        asset=await db.get(AssetModel,file_id)
        if not asset or asset.owner_id!=actor_id:raise HTTPException(403,'File is unavailable to this actor.')
        if asset.purpose!=purpose:raise HTTPException(422,'File purpose does not match association.')
        if asset.storage_key.startswith('offline:'):
            from src.phase2.models import OfflineDocumentModel
            document = await db.get(OfflineDocumentModel, asset.storage_key[8:])
            if document is None or (document.event_id, document.submission_id) != offline_scope:
                raise HTTPException(403, 'Document belongs to another application.')
            from src.journey.policy import authorize_staff
            await authorize_staff(db, await db.get(EventModel, document.event_id), actor_id)
        result.append(asset)
    return result

async def images(db,event_id):
    rows=(await db.scalars(select(AssetModel).join(EventImageModel,EventImageModel.file_id==AssetModel.id).where(EventImageModel.event_id==event_id).order_by(EventImageModel.position))).all()
    return [summary(row) for row in rows]
async def documents(db,registration_id):
    rows=(await db.scalars(select(AssetModel).join(RegistrationDocumentModel,RegistrationDocumentModel.file_id==AssetModel.id).where(RegistrationDocumentModel.registration_id==registration_id).order_by(RegistrationDocumentModel.position))).all()
    return [summary(row) for row in rows]
async def attach_images(db,event_id,ids,actor_id):
    await validate(db,ids,actor_id,'event_image')
    await db.execute(delete(EventImageModel).where(EventImageModel.event_id==event_id))
    await db.flush()
    for index,file_id in enumerate(ids):db.add(EventImageModel(event_id=event_id,file_id=file_id,position=index))
async def attach_documents(db,registration_id,ids,actor_id,offline_scope=None):
    await validate(db,ids,actor_id,'supporting_document',offline_scope)
    for index,file_id in enumerate(ids):db.add(RegistrationDocumentModel(registration_id=registration_id,file_id=file_id,position=index))
async def readable(db,asset,user):
    if asset.purpose=='event_image' and await db.scalar(select(EventImageModel.file_id).where(EventImageModel.file_id==asset.id).limit(1)):return True
    if user is None:raise HTTPException(401,'Authentication required.')
    if asset.owner_id==user.id:
        if asset.storage_key.startswith('offline:'):
            from src.phase2.models import OfflineDocumentModel
            from src.journey.policy import authorize_staff
            doc=await db.get(OfflineDocumentModel,asset.storage_key[8:])
            await authorize_staff(db,await db.get(EventModel,doc.event_id),user.id)
        return True
    if user.role.value=='organizer' and asset.purpose=='supporting_document':
        permitted=await db.scalar(select(RegistrationDocumentModel.file_id).join(RegistrationModel,RegistrationDocumentModel.registration_id==RegistrationModel.id).join(EventModel,EventModel.id==RegistrationModel.event_id).where(RegistrationDocumentModel.file_id==asset.id,EventModel.organizer_id==user.id).limit(1))
        if permitted:return True
    raise HTTPException(403,'File is unavailable to this actor.')

async def registration_payload(db,registration,actor_id):
    result={c.name:getattr(registration,c.name) for c in registration.__table__.columns}
    docs=await documents(db,registration.id)
    owner=await db.scalar(select(EventModel.organizer_id).where(EventModel.id==registration.event_id)) if docs else None
    visible=[]
    for doc in docs:
        asset=await db.get(AssetModel,doc['id'])
        if asset.storage_key.startswith('offline:') and actor_id==asset.owner_id:
            from src.users.models import UserModel
            await readable(db,asset,await db.get(UserModel,actor_id))
        if actor_id is not None and (asset.owner_id==actor_id or owner==actor_id):visible.append(doc)
    result['supporting_documents']=visible
    return result
