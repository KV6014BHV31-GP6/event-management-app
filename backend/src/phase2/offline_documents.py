"""Assisted document operations share the registration event lock and private asset ACL."""
from hashlib import sha256
import ulid
from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from src.journey.policy import authorize_staff
from src.phase2 import assets
from src.phase2.models import AssetModel, OfflineDocumentModel, SyncSubmissionModel
from src.phase2.sync import event_lookup


async def document_operation(db, public_id, submission_id, operation_id, actor_id, file=None):
    event = await event_lookup(db, public_id, lock=True)
    await authorize_staff(db, event, actor_id)
    document = await db.get(OfflineDocumentModel, operation_id)
    if document:
        asset = await db.get(AssetModel, document.file_id)
        if asset.owner_id != actor_id:
            raise HTTPException(403, 'Document unavailable to this account.')
        if (document.event_id, document.submission_id) != (event.id, submission_id):
            raise HTTPException(409, 'Document operation belongs to another application.')
    if file is None:
        if not document:
            raise HTTPException(404, 'No committed document receipt.')
    else:
        name, mime, _, data = await assets.read_upload(file, 'supporting_document')
        digest = sha256(data).hexdigest()
        if document:
            if (asset.name, asset.mime_type, document.sha256) != (name, mime, digest):
                raise HTTPException(409, 'Document operation content conflict.')
        else:
            if await db.get(SyncSubmissionModel, submission_id):
                raise HTTPException(409, 'Application already has a final submission receipt.')
            count = await db.scalar(select(func.count()).select_from(OfflineDocumentModel)
                .join(AssetModel).where(OfflineDocumentModel.event_id == event.id,
                    OfflineDocumentModel.submission_id == submission_id, AssetModel.owner_id == actor_id))
            if count >= 3:
                raise HTTPException(422, 'At most three documents per application.')
            asset = AssetModel(id=str(ulid.ULID()), owner_id=actor_id, purpose='supporting_document',
                name=name, mime_type=mime, size=len(data), storage_key='offline:' + operation_id)
            document = OfflineDocumentModel(operation_id=operation_id, file_id=asset.id, event_id=event.id,
                submission_id=submission_id, sha256=digest, content=data)
            try:
                db.add(asset)
                await db.flush()
                db.add(document)
                await db.flush()
            except IntegrityError:
                await db.rollback()
                raise HTTPException(409, 'Document operation conflict. Read the original receipt.') from None
    receipt = dict(operation_id=operation_id, client_submission_id=submission_id, event_public_id=public_id,
                   actor_id=actor_id, sha256=document.sha256, file=assets.summary(asset))
    await db.commit()
    return receipt
