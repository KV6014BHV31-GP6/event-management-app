from datetime import datetime,timezone
from fastapi import APIRouter,Depends,File,Form,Header,UploadFile,HTTPException,Query
from fastapi.responses import FileResponse
from fastapi import Response
from pydantic import UUID4
from urllib.parse import quote
from sqlalchemy import select,func
from sqlalchemy.ext.asyncio import AsyncSession
from src.auth.deps import get_current_user,get_optional_current_user
from src.core.database import get_async_db
from src.users.models import UserModel
from src.events.models import EventModel
from src.events.service import EventService
from src.events.schemas import PaginatedEventResponse
from src.registrations.models import RegistrationModel
from src.registrations.service import RegistrationService, authorized_registration_payload
from src.registrations.schemas import RegistrationResponse,RegistrationStatus
from src.phase2.models import AssetModel, OfflineDocumentModel
from src.phase2.offline_documents import document_operation
from src.phase2.schemas import SyncBatch,BatchReceipt,ItemReceipt,OfflineDocumentReceipt
from src.files.schemas import FileReference
from src.phase2 import assets,sync
from src.journey.models import JourneyState
from src.journey.policy import fresh, assignment_active, workflow

router=APIRouter(prefix='/api/v2',tags=['Phase2'])

@router.get('/me/leader-events')
async def leader_events(response:Response,user:UserModel=Depends(get_current_user),db:AsyncSession=Depends(get_async_db)):
    response.headers['Cache-Control']='no-store'
    actor=await fresh(db,user.id)
    if actor.role.value!='leader':raise HTTPException(403,'Leader required.')
    rows=(await db.execute(select(JourneyState,EventModel).join(EventModel,JourneyState.event_id==EventModel.id)
        .where(JourneyState.kind=='leader').order_by(EventModel.start_time,EventModel.id))).all()
    events=[]
    for assignment,event in rows:
        if assignment.data.get('leader_id')!=actor.id or not await assignment_active(db,assignment):continue
        work=await workflow(db,event)
        if not work:continue
        events.append({'public_id':event.public_id,'title':event.title,'workflow':{'state':work.data['state']},
                       'reserved_quota':assignment.data['reserved_quota']})
    return {'events':events}

@router.get('/me/events',response_model=PaginatedEventResponse)
async def owned_events(page:int=Query(1,ge=1),page_size:int=Query(20,ge=1,le=100,alias='pageSize'),user:UserModel=Depends(get_current_user),db:AsyncSession=Depends(get_async_db)):
    if user.role.value!='organizer':raise HTTPException(403,'Organizer required.')
    return await EventService(db).get_paginated_events(page,page_size,organizer_id=user.id)

@router.get('/me/registrations',response_model=list[RegistrationResponse])
async def owned_registrations(status:RegistrationStatus|None=Query(None),user:UserModel=Depends(get_current_user),db:AsyncSession=Depends(get_async_db)):
    if user.role.value!='organizer':raise HTTPException(403,'Organizer required.')
    query=select(RegistrationModel).join(EventModel,EventModel.id==RegistrationModel.event_id).where(EventModel.organizer_id==user.id)
    if status:query=query.where(RegistrationModel.status==status.value)
    registrations=(await db.scalars(query.order_by(RegistrationModel.created_at.desc(),RegistrationModel.id))).all()
    return [await authorized_registration_payload(db,row,user.id) for row in registrations]

@router.post('/events/{public_id}/offline-batches',response_model=BatchReceipt,response_model_exclude_unset=True)
async def submit_batch(public_id:str,payload:SyncBatch,user:UserModel=Depends(get_current_user),db:AsyncSession=Depends(get_async_db)):
    return await sync.submit(db,public_id,payload,user.id)
@router.get('/events/{public_id}/offline-batches/{batch_id}',response_model=BatchReceipt,response_model_exclude_unset=True)
async def batch_receipt(public_id:str,batch_id:str,user:UserModel=Depends(get_current_user),db:AsyncSession=Depends(get_async_db)):
    return await sync.get_receipt(db,public_id,batch_id,user.id)
@router.get('/events/{public_id}/offline-submissions/{submission_id}',response_model=ItemReceipt,response_model_exclude_unset=True)
async def submission_receipt(public_id:str,submission_id:str,user:UserModel=Depends(get_current_user),db:AsyncSession=Depends(get_async_db)):
    return await sync.get_receipt(db,public_id,submission_id,user.id,True)
@router.post('/files',status_code=201,response_model=FileReference)
async def upload_file(
    file: UploadFile = File(...),
    purpose: str = Form(...),
    operation_id: UUID4 | None = Header(None, alias='X-Upload-Operation-Id'),
    user: UserModel = Depends(get_current_user),
    db: AsyncSession = Depends(get_async_db),
):
    return await assets.upload(db, user, file, purpose, operation_id)


@router.get('/files/receipts/{operation_id}', response_model=FileReference)
async def upload_receipt(
    operation_id: UUID4,
    response: Response,
    user: UserModel = Depends(get_current_user),
    db: AsyncSession = Depends(get_async_db),
):
    response.headers['Cache-Control'] = 'no-store'
    return await assets.upload_receipt(db, user.id, operation_id)

document_path = '/events/{public_id}/offline-submissions/{submission_id}/documents/{operation_id}'

@router.put(document_path, response_model=OfflineDocumentReceipt)
async def save_offline_document(public_id:str, submission_id:UUID4, operation_id:UUID4, file:UploadFile, response:Response,
                                user:UserModel=Depends(get_current_user), db:AsyncSession=Depends(get_async_db)):
    response.headers['Cache-Control'] = 'no-store'
    return await document_operation(db,public_id,str(submission_id),str(operation_id),user.id,file)

@router.get(document_path, response_model=OfflineDocumentReceipt)
async def offline_document_receipt(public_id:str, submission_id:UUID4, operation_id:UUID4, response:Response,
                                   user:UserModel=Depends(get_current_user), db:AsyncSession=Depends(get_async_db)):
    response.headers['Cache-Control'] = 'no-store'
    return await document_operation(db,public_id,str(submission_id),str(operation_id),user.id)

@router.get('/files/{file_id}/content')
async def file_content(file_id:str,user:UserModel|None=Depends(get_optional_current_user),db:AsyncSession=Depends(get_async_db)):
    asset=await db.get(AssetModel,file_id)
    if asset is None:raise HTTPException(404,'File not found.')
    await assets.readable(db,asset,user)
    if asset.storage_key.startswith('offline:'):
        content = await db.scalar(select(OfflineDocumentModel.content).where(OfflineDocumentModel.file_id==file_id))
        if content is None:raise HTTPException(404,'File not found.')
        return Response(content,media_type=asset.mime_type,headers={
            'Content-Disposition': "attachment; filename*=utf-8''"+quote(asset.name,safe=''),
            'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'})
    path=(assets.directory()/asset.storage_key).resolve()
    if not path.is_relative_to(assets.directory()) or not path.is_file():raise HTTPException(404,'File not found.')
    return FileResponse(path,media_type=asset.mime_type,filename=asset.name,
        content_disposition_type='inline' if asset.purpose=='event_image' else 'attachment',
        headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'})
@router.post('/registrations/{registration_id}/cancel')
async def organizer_cancel(registration_id:str,user:UserModel=Depends(get_current_user),db:AsyncSession=Depends(get_async_db)):
    fresh=await db.scalar(select(UserModel).where(UserModel.id==user.id).execution_options(populate_existing=True))
    if fresh.role.value!='organizer':raise HTTPException(403,'Organizer required.')
    registration=await RegistrationService.cancel_user_registration(db,registration_id,user.id,organizer_owner=True)
    return await assets.registration_payload(db,registration,user.id)
@router.get('/analytics/registrations')
async def analytics(user:UserModel=Depends(get_current_user),db:AsyncSession=Depends(get_async_db)):
    if user.role.value!='organizer':raise HTTPException(403,'Organizer required.')
    rows=(await db.execute(select(RegistrationModel.status,RegistrationModel.channel,func.count()).join(EventModel,EventModel.id==RegistrationModel.event_id).where(EventModel.organizer_id==user.id).group_by(RegistrationModel.status,RegistrationModel.channel))).all()
    statuses={key:0 for key in ['pending','approved','waiting','rejected','cancelled']};channels={key:0 for key in ['online','offline','walkin','ocr']}
    for status,channel,count in rows:statuses[status.value]+=count;channels[channel.value]+=count
    events=(await db.execute(select(EventModel.id,EventModel.public_id,EventModel.title,func.count(RegistrationModel.id)).outerjoin(RegistrationModel,RegistrationModel.event_id==EventModel.id).where(EventModel.organizer_id==user.id).group_by(EventModel.id,EventModel.public_id,EventModel.title).order_by(EventModel.id))).all()
    return {'actor_id':user.id,'as_of_utc':datetime.now(timezone.utc).isoformat(),'source':'PostgreSQL registrations/events',
        'definition':'Counts persisted registration rows across events owned by this organizer, including all statuses; not attendance, reach, conversion or ROI.',
        'totals':{'events':len(events),'registrations':sum(statuses.values())},'by_status':statuses,'by_channel':channels,
        'events':[{'public_id':public,'title':title,'registrations':count} for _,public,title,count in events]}
