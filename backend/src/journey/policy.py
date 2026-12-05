"""Shared managed policy used by both legacy and versioned operations."""
from datetime import datetime, timezone
from fastapi import HTTPException
from sqlalchemy import select
from src.journey.models import JourneyState
from src.users.models import UserModel

def now(): return datetime.now(timezone.utc)
def iso(value=None): return (value or now()).astimezone(timezone.utc).isoformat().replace('+00:00','Z')
def dt(value):
    if isinstance(value, str): value=datetime.fromisoformat(value.replace('Z','+00:00'))
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)
def fail(code, status=409, message=None, *, field=None):
    detail = {'code': code, 'message': message or code.replace('_', ' ').capitalize()}
    if field is not None:
        detail['field'] = field
    raise HTTPException(status, detail)


def schedule_time(field, value):
    try:
        return dt(value)
    except (AttributeError, TypeError, ValueError, OverflowError):
        fail('INVALID_INPUT', 422, 'Enter a valid date and time.', field=field)


def validate_schedule(start, end, registration_open, registration_close, checkin_open, checkin_close):
    if end <= start:
        fail('INVALID_INPUT', 422, 'Event end must be later than its start.', field='end_time')
    if not registration_open < registration_close <= end:
        fail('INVALID_INPUT', 422, 'Registration must close after it opens and by the event end.',
             field='registration_closes_at')
    if checkin_open >= end:
        fail('INVALID_INPUT', 422, 'Check-in must open before the event ends.', field='checkin_opens_at')
    if checkin_close <= checkin_open or checkin_close < start:
        fail('INVALID_INPUT', 422, 'Check-in must close after it opens and at or after the event start.',
             field='checkin_closes_at')


def booking_cutoff(event, work):
    end = dt(event.end_time)
    checkin_end = work.data.get('policy', {}).get('checkin_closes_at') if work else None
    return min(end, dt(checkin_end)) if checkin_end else end


def booking_actions_open(event, work):
    return work is not None and work.data['state'] == 'published' and now() < booking_cutoff(event, work)


async def assignment_active(db, assignment):
    if not assignment or not assignment.data['active']:
        return False
    leader_id = assignment.data['leader_id']
    leader = await db.get(UserModel, leader_id, populate_existing=True)
    access = await state(db, 'account:' + leader_id)
    return bool(leader and leader.role.value == 'leader' and
                (not access or access.data.get('enabled', True)))


async def require_capacity(db, event, updates):
    from src.journey.allocation import capacity_breakdown
    quota, _ = await capacity_breakdown(db, event)
    for pool, counts in quota.items():
        committed = counts['approved'] + counts['offer_holds'] + counts['reserved_remaining']
        if updates.get(pool + '_quota', counts['capacity']) < committed:
            fail('CAPACITY_UNAVAILABLE')


def require_booking_actions(event, work):
    if not booking_actions_open(event, work):
        fail('EVENT_CLOSED')


def corrections_open(event, work):
    return work.data['state'] not in {'cancelled', 'completed'} and now() < dt(event.end_time)
async def state(db,key):
    # Autoflush is intentionally disabled globally. Preserve this transaction's own changes before fresh reads under the event lock.
    await db.flush()
    return await db.get(JourneyState,key,populate_existing=True)
async def put(db,key,kind,data,event_id=None,version=1):
    row=await state(db,key)
    if row:row.data=dict(data);row.version+=1
    else:row=JourneyState(key=key,kind=kind,event_id=event_id,version=version,data=dict(data));db.add(row)
    await db.flush();return row
async def enabled(db,actor_id):
    from src.accounts.security import recheck_generation
    await recheck_generation(db,actor_id)
    access=await state(db,'account:'+actor_id)
    if access and not access.data.get('enabled',True):fail('FORBIDDEN',403)
async def fresh(db,actor_id):
    if not actor_id:fail('AUTH_REQUIRED',401)
    user=await db.scalar(select(UserModel).where(UserModel.id==actor_id).with_for_update().execution_options(populate_existing=True))
    if not user:fail('AUTH_REQUIRED',401)
    await enabled(db,actor_id);return user
async def workflow(db,event):return await state(db,'event:'+event.public_id)
async def authorize_staff(db,event,actor_id,owner=False):
    actor=await fresh(db,actor_id)
    if actor.role.value=='organizer' and event.organizer_id==actor_id:return actor
    assignment=await state(db,'leader:'+event.public_id+':'+actor_id)
    if not owner and actor.role.value=='leader' and assignment and assignment.data['active']:return actor
    fail('FORBIDDEN',403)
async def admission(db,event,actor_id=None,staff=False):
    work=await workflow(db,event)
    actor=await fresh(db,actor_id) if actor_id else None
    if work:
        if staff or actor and actor.role.value in {"leader","organizer"}:await authorize_staff(db,event,actor_id)
        instant = now()
        if work.data['state'] != 'published' or instant >= dt(event.end_time):fail('EVENT_CLOSED')
        if not dt(work.data['registration_opens_at'])<=instant<=min(dt(work.data['registration_closes_at']),booking_cutoff(event,work)):fail('WINDOW_CLOSED')
    elif dt(event.end_time) <= now():
        fail('EVENT_CLOSED', 400, 'Registration rejected. This event has ended.')
    return work
async def mutable(db,event):
    work=await workflow(db,event)
    if work and work.data['state'] in {'cancelled','completed'}:fail('EVENT_CLOSED')
    return work
async def bump(db,event):
    work=await workflow(db,event)
    if work:work.version+=1;await db.flush()
    return work
