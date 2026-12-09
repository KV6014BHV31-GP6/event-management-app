"""Shared booking allocation. Caller holds the event lock; no helper commits."""
from collections import Counter
from datetime import timedelta
from uuid import uuid4
from sqlalchemy import select
from src.journey.policy import assignment_active, booking_cutoff, dt, fail, iso, mutable, now, put, state, workflow
from src.journey.models import JourneyState
from src.events.models import EventStatusEnum
from src.users.models import UserModel
from src.participants.models import ParticipantModel
from src.registrations.models import RegistrationModel, RegistrationStatusEnum as Status

async def registrations(db, event):
    await db.flush()
    return list((await db.scalars(select(RegistrationModel).where(
        RegistrationModel.event_id == event.id
    ).order_by(RegistrationModel.waitlisted_at.asc().nulls_last(), RegistrationModel.created_at,
               RegistrationModel.id).execution_options(populate_existing=True))).all())
def pool(reg):return 'online' if reg.channel.value=='online' else 'offline'
async def meta(db,reg,create=True):
    row=await state(db,'registration:'+reg.id)
    if not row and not create:return JourneyState(key='registration:'+reg.id,kind='registration',event_id=reg.event_id,version=0,data={'review':'awaiting_review','reason':None,'updated_at':iso(),'entry_operator_id':reg.created_by_user_id,'attributed_leader_id':None,'source_kind':'unknown','source_evidence':'unknown'})
    if not row:row=await put(db,'registration:'+reg.id,'registration',{'review':'awaiting_review','reason':None,'updated_at':iso(),'entry_operator_id':reg.created_by_user_id,'attributed_leader_id':None,'source_kind':'unknown','source_evidence':'unknown'},reg.event_id)
    return row
async def offers(db, event):
    await db.flush()
    return list((await db.scalars(select(JourneyState).where(
        JourneyState.event_id == event.id, JourneyState.kind == 'offer'
    ).execution_options(populate_existing=True))).all())


def allocations_open(event, work):
    return (event.status == EventStatusEnum.active and (not work or work.data['state'] == 'published')
            and now() < booking_cutoff(event, work))


def offer_minutes(work):
    return work.data['policy']['offer_minutes'] if work else 30


def permits_auto(event, setting):
    return bool(setting and setting.event_id == event.id and
                setting.data.get('organizer_id') == event.organizer_id and
                setting.data.get('allow_auto_confirm') is True)


def has_consent(event, reg, person, preference):
    # No inherited permission from another booking, operator or prior date.
    if not (preference and preference.event_id == event.id and person and
            preference.data.get('participant_id') == reg.participant_id and
            preference.data.get('event_start') == iso(dt(event.start_time)) and
            preference.data.get('auto_confirm') is True):
        return False
    if person.user_id:
        return preference.data.get('user_id') == person.user_id
    # A null account alone is not consent. Only the verified booking-grant path
    # writes this explicit source and registration binding.
    return (preference.data.get('user_id') is None and
            preference.data.get('consent_source') == 'guest' and
            preference.data.get('registration_id') == reg.id)


async def invalidate_consents(db, event):
    """A reverted date must not bring a pre-reschedule permission back to life."""
    await db.flush()
    rows = await db.scalars(select(JourneyState).where(
        JourneyState.kind == 'auto_consent', JourneyState.event_id == event.id
    ).execution_options(populate_existing=True))
    for row in rows:
        row.data = {**row.data, 'auto_confirm': False, 'rescheduled_at': iso()}
        row.version += 1
    await db.flush()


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
                for a in assignments if await assignment_active(db, a)}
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
    # A legacy event may already have over-allocated one pool. Never compound it.
    remaining_total = sum(q['capacity'] - q['approved'] - q['offer_holds'] for q in quota.values())
    return max(0, min(entry['remaining_total'] - other_reserved, remaining_total))


async def available(db, event, p, reg=None):
    quota, reserved = await capacity_breakdown(db, event)
    return available_from_quota(quota, reserved, p, reg.created_by_user_id if reg else None)
async def message(db,event,reg,kind,key,text,scheduled=None):
    from src.notifications.repo import NotificationRepository
    return await NotificationRepository.create(db,event=event,reg=reg,kind=kind,key=key,message=text,
        scheduled_at=scheduled if kind=='reminder' else None,
        due_at=iso(), expires_at=scheduled if kind in {'waitlist_offer','reminder'} else None,
        delivery_status='failed' if kind in __import__('os').getenv('NU_DEMO_OUTBOX_FAIL_KINDS','').split(',') else 'pending')

async def confirm(db, event, reg, metadata, method=None):
    """Persist the confirmation, corresponding outbox notice and future reminders together."""
    from src.reminders.service import ReminderService
    reg.status = Status.approved
    reg.updated_at = now()
    metadata.data = {**metadata.data, 'confirmation_method': method, 'updated_at': iso()}
    metadata.version += 1
    if method == 'automatic':
        key = f'waitlist-confirmed:{reg.id}:{metadata.version}'
        await message(db, event, reg, 'waitlist_confirmed', key, 'Your waitlisted booking is now confirmed.')
    else:
        await message(db, event, reg, 'confirmation', 'confirm:' + reg.id, 'Your synthetic booking is confirmed.')
    await ReminderService().create_reminders_for_approved_registration(db, reg.id)


async def allocate(db, event, reg, actor_id):
    work = await workflow(db, event)
    if not allocations_open(event, work):
        fail('EVENT_CLOSED')
    m = await meta(db, reg)
    if reg.status != Status.pending or m.data['review'] == 'correction_requested':
        fail('INVALID_TRANSITION')
    if not await candidate_enabled(db, event, reg):
        fail('INVALID_TRANSITION')
    # An approval must never jump ahead of eligible, already reviewed waiters.
    await reconcile(db, event)
    free = await available(db, event, pool(reg), reg)
    if not allocations_open(event, work):
        fail('EVENT_CLOSED')
    reg.reviewed_by_user_id = actor_id
    reg.reviewed_at = now()
    m.data = {**m.data, 'review': 'eligible', 'reason': None, 'updated_at': iso(),
              'offer_expired': False, 'confirmation_method': None}
    if free:
        await confirm(db, event, reg, m)
    else:
        reg.status = Status.waiting
        reg.waitlisted_at = now()
        m.version += 1
        await message(db, event, reg, 'waitlisted', 'waitlisted:' + reg.id,
                      'Your synthetic application is waitlisted; no place is confirmed.')
    await db.flush()


async def candidate_enabled(db, event, reg):
    # Re-read under row locks. Entry operator and booking owner can be different.
    person = await db.get(ParticipantModel, reg.participant_id, populate_existing=True)
    if not person:
        return False
    account_ids = {reg.created_by_user_id, person.user_id} - {None}
    for account_id in sorted(account_ids):
        actor = await db.scalar(select(UserModel).where(UserModel.id == account_id)
                                .with_for_update(read=True).execution_options(populate_existing=True))
        access = await state(db, 'account:' + account_id)
        if not actor or access and not access.data.get('enabled', True):
            return False
        if account_id == person.user_id and actor.role.value != 'user' and await workflow(db, event):
            return False
        if account_id == reg.created_by_user_id and actor.role.value == 'leader':
            assignment = await state(db, 'leader:' + event.public_id + ':' + account_id)
            if (not assignment and await workflow(db, event)) or (assignment and not assignment.data['active']):
                return False
        elif account_id == reg.created_by_user_id and actor.role.value == 'organizer':
            if event.organizer_id != account_id:
                return False
        elif account_id == reg.created_by_user_id and actor.role.value == 'user' and person.user_id != account_id:
            return False
    return True


async def eligible_waiter(db, event, work, reg):
    if not reg or reg.event_id != event.id or reg.status != Status.waiting:
        return False
    m = await meta(db, reg, False)
    if not work and m.version == 0 and reg.reviewed_at and reg.reviewed_by_user_id and reg.waitlisted_at:
        # Legacy approval wrote these fields before Journey review metadata existed.
        m = await meta(db, reg)
        m.data = {**m.data, 'review': 'eligible', 'updated_at': iso(dt(reg.reviewed_at))}
    return (m.data.get('review') == 'eligible' and not m.data.get('offer_expired')
            and await candidate_enabled(db, event, reg))


async def settle_offer(db, offer, outcome):
    from src.notifications.repo import NotificationRepository
    offer.data = {**offer.data, 'state': outcome, 'settled_at': iso()}
    offer.version += 1
    await NotificationRepository.cancel_offer(db, offer, reason='OFFER_' + outcome.upper())


async def resolve_offer(db, event, reg, offer, decision, actor_id):
    """Caller checks ownership, version and immutable replay under the event lock."""
    work = await workflow(db, event)
    if decision not in {'accept', 'decline'}:
        fail('NOT_FOUND', 404)
    if not active_offer(offer, now()):
        fail('OFFER_EXPIRED')
    if not allocations_open(event, work):
        fail('EVENT_CLOSED')
    if (offer.event_id != event.id or reg.event_id != event.id or
            offer.data['registration_id'] != reg.id or offer.data['pool'] != pool(reg) or
            reg.status != Status.waiting):
        fail('INVALID_TRANSITION')
    if decision == 'decline':
        await settle_offer(db, offer, 'declined')
        await cancel(db, event, reg, actor_id)
        return
    if not await eligible_waiter(db, event, work, reg):
        fail('INVALID_TRANSITION')
    # Release just this hold locally before computing remaining & reserved quota.
    # Any subsequent failure rolls this change and the outbox back atomically.
    await settle_offer(db, offer, 'accepted')
    if not await available(db, event, pool(reg), reg):
        fail('CAPACITY_UNAVAILABLE')
    if now() >= min(dt(offer.data['expires_at']), booking_cutoff(event, work)):
        fail('OFFER_EXPIRED')
    await confirm(db, event, reg, await meta(db, reg), 'accepted')


async def reconcile(db, event, *, released_pool=None):
    work = await mutable(db, event)
    if work and work.data['state'] != 'published':
        fail('EVENT_CLOSED')
    cutoff = booking_cutoff(event, work)
    changed = False
    held = set()
    pools = {released_pool} if released_pool else {'online', 'offline'}
    for offer in await offers(db, event):
        if offer.data['state'] != 'offered':
            continue
        reg = await db.get(RegistrationModel, offer.data['registration_id'], populate_existing=True)
        if (not reg or reg.event_id != event.id or reg.status != Status.waiting or
                pool(reg) != offer.data['pool'] or event.status != EventStatusEnum.active):
            await settle_offer(db, offer, 'invalidated')
        elif min(dt(offer.data['expires_at']), cutoff) <= now():
            await settle_offer(db, offer, 'expired')
            m = await meta(db, reg)
            m.data = {**m.data, 'offer_expired': True}
            m.version += 1
            await message(db, event, reg, 'offer_expired', 'expired:' + offer.key,
                          'Your synthetic offer expired.')
        elif not await eligible_waiter(db, event, work, reg):
            await settle_offer(db, offer, 'invalidated')
        else:
            # A live hold remains an offer regardless of later preference changes.
            held.add(reg.id)
            continue
        pools.add(offer.data['pool'])
        changed = True
    if not allocations_open(event, work):
        return changed
    rows = await registrations(db, event)
    quota, reserved = await capacity_breakdown(db, event, rows)
    setting = await state(db, 'auto-policy:' + event.public_id)
    for reg in rows:
        if reg.status != Status.waiting or reg.id in held or pool(reg) not in pools:
            continue
        if not available_from_quota(quota, reserved, pool(reg), reg.created_by_user_id):
            continue
        if not await eligible_waiter(db, event, work, reg):
            continue
        # Only now, after FIFO and pool selection, may consent affect the outcome.
        preference = await state(db, 'auto-consent:' + reg.id)
        person = await db.get(ParticipantModel, reg.participant_id)
        participant_account = await db.get(UserModel, person.user_id) if person.user_id and preference else None
        instant = now()
        if instant >= cutoff:
            break
        if (permits_auto(event, setting) and has_consent(event, reg, person, preference)
                and (person.user_id is None or
                     participant_account and participant_account.role.value == 'user')):
            m = await meta(db, reg)
            m.data = {**m.data, 'auto_policy_version': setting.version,
                      'auto_consent_version': preference.version}
            await confirm(db, event, reg, m, 'automatic')
        else:
            identifier = str(uuid4())
            expiry = iso(min(instant + timedelta(minutes=offer_minutes(work)), cutoff))
            await put(db, 'offer:' + identifier, 'offer',
                      {'id': identifier, 'registration_id': reg.id, 'pool': pool(reg),
                       'state': 'offered', 'expires_at': expiry}, event.id)
            await message(db, event, reg, 'waitlist_offer', 'offer:' + identifier,
                          'A synthetic booking place is offered; accept before expiry.', expiry)
        changed = True
        quota, reserved = await capacity_breakdown(db, event, rows)
    await db.flush()
    return changed


async def cancel(db, event, reg, actor_id):
    work = await mutable(db, event)
    if now() >= dt(event.end_time):
        fail('EVENT_CLOSED')
    if await state(db, 'arrival:' + reg.id):
        fail('INVALID_TRANSITION')
    if reg.status == Status.cancelled:
        return
    if reg.status == Status.rejected:
        fail('INVALID_TRANSITION')
    reg.status = Status.cancelled
    reg.cancelled_at = now()
    reg.cancelled_by_user_id = actor_id
    from src.reminders.service import ReminderService
    await ReminderService().cancel_registration_reminders(db, reg.id)
    m = await meta(db, reg)
    m.version += 1
    for offer in await offers(db, event):
        if offer.data['registration_id'] == reg.id and offer.data['state'] == 'offered':
            await settle_offer(db, offer, 'invalidated')
    await message(db, event, reg, 'cancellation', 'cancel:' + reg.id,
                  'Your synthetic booking is cancelled.')
    await db.flush()
    if not work or work.data['state'] == 'published':
        await reconcile(db, event, released_pool=pool(reg))


async def offer_status(db, event, work, reg, metadata):
    instant = now()
    offer = None
    expired = bool(metadata.data.get('offer_expired'))
    if reg.status == Status.waiting:
        for item in await offers(db, event):
            if item.data['registration_id'] != reg.id or item.data['state'] != 'offered':
                continue
            if instant >= min(dt(item.data['expires_at']), booking_cutoff(event, work)):
                expired = True
            elif allocations_open(event, work) and metadata.data.get('review') == 'eligible':
                offer = {**item.data, 'version': item.version}
    return offer, expired and not offer
