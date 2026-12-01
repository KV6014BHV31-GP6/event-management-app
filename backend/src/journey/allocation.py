"""Atomic managed allocation. Caller holds event lock; no helper commits."""
from collections import Counter
from datetime import timedelta
from uuid import uuid4
from sqlalchemy import select
from src.journey.policy import *
from src.journey.models import JourneyState
from src.users.models import UserModel
from src.participants.models import ParticipantModel
from src.registrations.models import RegistrationModel, RegistrationStatusEnum as Status

async def registrations(db,event):return list((await db.scalars(select(RegistrationModel).where(RegistrationModel.event_id==event.id).order_by(RegistrationModel.waitlisted_at.asc(),RegistrationModel.created_at.asc(),RegistrationModel.id.asc()))).all())
def pool(reg):return 'online' if reg.channel.value=='online' else 'offline'
async def meta(db,reg,create=True):
    row=await state(db,'registration:'+reg.id)
    if not row and not create:return JourneyState(key='registration:'+reg.id,kind='registration',event_id=reg.event_id,version=0,data={'review':'awaiting_review','reason':None,'updated_at':iso(),'entry_operator_id':reg.created_by_user_id,'attributed_leader_id':None,'source_kind':'unknown','source_evidence':'unknown'})
    if not row:row=await put(db,'registration:'+reg.id,'registration',{'review':'awaiting_review','reason':None,'updated_at':iso(),'entry_operator_id':reg.created_by_user_id,'attributed_leader_id':None,'source_kind':'unknown','source_evidence':'unknown'},reg.event_id)
    return row
async def offers(db,event):return list((await db.scalars(select(JourneyState).where(JourneyState.event_id==event.id,JourneyState.kind=='offer'))).all())


def active_offer(offer, instant):
    return offer.data['state'] == 'offered' and dt(offer.data['expires_at']) > instant


def pool_counts(event, rows, held):
    return {
        p: {'capacity': getattr(event, p + '_quota'),
            'approved': sum(r.status == Status.approved and pool(r) == p for r in rows),
            'offer_holds': sum(r.data['pool'] == p for r in held)}
        for p in ('online', 'offline')
    }


async def counts(db, event):
    rows = await registrations(db, event)
    instant = now()
    held = [offer for offer in await offers(db, event) if active_offer(offer, instant)]
    return pool_counts(event, rows, held)


async def capacity_breakdown(db, event, rows=None):
    if rows is None:
        rows = await registrations(db, event)
    instant = now()
    held = [offer for offer in await offers(db, event) if active_offer(offer, instant)]
    held_ids = {offer.data['registration_id'] for offer in held}
    occupied = Counter(r.created_by_user_id for r in rows if pool(r) == 'offline' and
                       (r.status == Status.approved or r.id in held_ids))
    assignments = (await db.scalars(select(JourneyState).where(
        JourneyState.event_id == event.id, JourneyState.kind == 'leader'))).all()
    reserved = {a.data['leader_id']: max(0, a.data['reserved_quota'] - occupied[a.data['leader_id']])
                for a in assignments if a.data['active']}
    quota = pool_counts(event, rows, held)
    for key, entry in quota.items():
        remaining = max(0, entry['capacity'] - entry['approved'] - entry['offer_holds'])
        reserved_remaining = sum(reserved.values()) if key == 'offline' else 0
        entry.update(available=remaining, remaining_total=remaining, reserved_remaining=reserved_remaining,
                     allocatable=max(0, remaining - reserved_remaining))
    return quota, reserved


def available_from_quota(quota, reserved, p, operator=None):
    entry = quota[p]
    other_reserved = entry['reserved_remaining'] - (reserved.get(operator, 0) if p == 'offline' else 0)
    return max(0, entry['remaining_total'] - other_reserved)


async def available(db, event, p, reg=None):
    quota, reserved = await capacity_breakdown(db, event)
    return available_from_quota(quota, reserved, p, reg.created_by_user_id if reg else None)
async def message(db,event,reg,kind,key,text,scheduled=None):
    from src.notifications.repo import NotificationRepository
    return await NotificationRepository.create(db,event=event,reg=reg,kind=kind,key=key,message=text,
        scheduled_at=scheduled if kind=='reminder' else None,
        due_at=iso(), expires_at=scheduled if kind in {'waitlist_offer','reminder'} else None,
        delivery_status='failed' if kind in __import__('os').getenv('NU_DEMO_OUTBOX_FAIL_KINDS','').split(',') else 'pending')
async def allocate(db,event,reg,actor_id):
    require_booking_actions(event, await workflow(db, event))
    m=await meta(db,reg)
    if reg.status!=Status.pending or m.data['review']=='correction_requested':fail('INVALID_TRANSITION')
    await reconcile(db,event)
    reg.status=Status.approved if await available(db,event,pool(reg),reg)>0 else Status.waiting
    reg.reviewed_by_user_id=actor_id;reg.reviewed_at=now()
    if reg.status==Status.waiting:reg.waitlisted_at=now()
    m.data={**m.data,'review':'eligible','reason':None,'updated_at':iso()};m.version+=1
    if reg.status==Status.approved:await message(db,event,reg,'confirmation','confirm:'+reg.id,'Your synthetic booking is confirmed.')
    else:await message(db,event,reg,'waitlisted','waitlisted:'+reg.id,'Your synthetic application is waitlisted; no place is confirmed.')
    from src.reminders.service import ReminderService
    await ReminderService().create_reminders_for_approved_registration(db,reg.id)
    await db.flush()
async def candidate_enabled(db,event,reg):
    # Participant identity and entry operator are independent account bindings.
    # Lock current accounts before reading access so a concurrent disable cannot
    # commit between this eligibility check and the offer/outbox transaction.
    person=await db.get(ParticipantModel,reg.participant_id)
    account_ids={reg.created_by_user_id,person.user_id if person else None}-{None}
    for account_id in sorted(account_ids):
        actor=await db.scalar(select(UserModel).where(UserModel.id==account_id).with_for_update().execution_options(populate_existing=True))
        access=await state(db,'account:'+account_id)
        if not actor or access and not access.data.get('enabled',True):return False
        if account_id==reg.created_by_user_id and actor.role.value=='leader':
            assignment=await state(db,'leader:'+event.public_id+':'+account_id)
            if not assignment or not assignment.data['active']:return False
    return True

async def reconcile(db,event):
    work=await mutable(db,event)
    if not work or work.data['state']!='published':fail('EVENT_CLOSED')
    instant = now()
    existing_offers = await offers(db, event)
    changed = False
    for offer in existing_offers:
        if offer.data['state']=='offered' and min(dt(offer.data['expires_at']), dt(event.end_time)) <= instant:
            offer.data={**offer.data,'state':'expired'};offer.version+=1
            reg=await db.get(RegistrationModel,offer.data['registration_id'])
            # Expired candidates cannot immediately reacquire a hold before FIFO peers.
            m=await meta(db,reg);m.data={**m.data,'offer_expired':True};m.version+=1
            await message(db,event,reg,'offer_expired','expired:'+offer.key,'Your synthetic offer expired.')
            changed = True
    if not booking_actions_open(event, work):
        return changed
    held_registrations = {offer.data['registration_id'] for offer in existing_offers if active_offer(offer, instant)}
    for reg in await registrations(db,event):
        if reg.status!=Status.waiting or reg.id in held_registrations:continue
        m=await meta(db,reg,False)
        if m.data['review']!='eligible' or m.data.get('offer_expired'):continue
        if not await candidate_enabled(db,event,reg):continue
        if await available(db,event,pool(reg),reg)<=0:continue
        identifier=str(uuid4());expiry=iso(min(instant+timedelta(minutes=work.data['policy']['offer_minutes']), dt(event.end_time)))
        await put(db,'offer:'+identifier,'offer',{'id':identifier,'registration_id':reg.id,'pool':pool(reg),'state':'offered','expires_at':expiry},event.id)
        await message(db,event,reg,'waitlist_offer','offer:'+identifier,'A synthetic booking place is offered; accept before expiry.',expiry)
        changed = True
    await db.flush()
    return changed
async def cancel(db,event,reg,actor_id):
    await mutable(db,event)
    arrival=await state(db,'arrival:'+reg.id)
    if arrival:fail('INVALID_TRANSITION')
    if reg.status==Status.cancelled:return
    if reg.status==Status.rejected:fail('INVALID_TRANSITION')
    reg.status=Status.cancelled;reg.cancelled_at=now();reg.cancelled_by_user_id=actor_id
    from src.reminders.service import ReminderService
    await ReminderService().cancel_registration_reminders(db,reg.id)
    m=await meta(db,reg);m.version+=1
    for offer in await offers(db,event):
        if offer.data['registration_id']==reg.id and offer.data['state']=='offered':offer.data={**offer.data,'state':'invalidated'};offer.version+=1
    await message(db,event,reg,'cancellation','cancel:'+reg.id,'Your synthetic booking is cancelled.')
    await db.flush()
    work=await workflow(db,event)
    if work.data['state']=='published':await reconcile(db,event)
