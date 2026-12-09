"""Event policy and individual consent for both registration API generations."""
from typing import Literal

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select

from src.auth.deps import get_current_user, get_optional_current_user
from src.core.database import get_async_db
from src.events.models import EventModel, EventStatusEnum
from src.journey import allocation as alloc, policy
from src.journey.router import Envelope, expect, operation_old, profile, receipt, reg_access
from src.participants.models import ParticipantModel
from src.registrations.models import RegistrationStatusEnum as Status
from src.registrations.service import lock_registration, rollback_write


def private_response(response: Response):
    response.headers['Cache-Control'] = 'no-store'


router = APIRouter(prefix='/api/v2/waitlist', tags=['Waitlist'], dependencies=[Depends(private_response)])


class Setting(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    expected_version: int = Field(ge=0)


class EventSetting(Setting):
    allow_auto_confirm: bool


class Preference(Setting):
    auto_confirm: bool


def version(row):
    return row.version if row else 0


def check_version(row, change):
    if change.expected_version != version(row):
        policy.fail('STALE_VERSION')


def editable(event, work):
    return (event.status == EventStatusEnum.active and policy.now() < alloc.booking_cutoff(event, work)
            and (not work or work.data['state'] in {'draft', 'published', 'postponed'}))


@rollback_write
async def event_setting(db, public_id, user, change=None):
    event = await db.scalar(select(EventModel).where(EventModel.public_id == public_id)
                            .with_for_update().execution_options(populate_existing=True))
    if not event:
        policy.fail('NOT_FOUND', 404)
    await policy.authorize_staff(db, event, user.id, owner=True)
    work = await policy.workflow(db, event)
    can_edit = editable(event, work)
    key = 'auto-policy:' + public_id
    row = await policy.state(db, key)
    if change:
        if not can_edit:
            policy.fail('EVENT_CLOSED')
        check_version(row, change)
        row = await policy.put(db, key, 'auto_policy',
                               {'allow_auto_confirm': change.allow_auto_confirm,
                                'organizer_id': user.id, 'recorded_at': policy.iso()}, event.id)
    value = {'version': version(row), 'allow_auto_confirm': alloc.permits_auto(event, row),
             'offer_minutes': alloc.offer_minutes(work), 'editable': can_edit}
    if change:
        await db.commit()
    return value


@router.get('/events/{public_id}')
async def read_policy(public_id: str, db=Depends(get_async_db), user=Depends(get_current_user)):
    return await event_setting(db, public_id, user)


@router.put('/events/{public_id}')
async def set_policy(public_id: str, change: EventSetting, db=Depends(get_async_db), user=Depends(get_current_user)):
    return await event_setting(db, public_id, user, change)


@rollback_write
async def preference(db, registration_id, user, request, change=None):
    event, reg = await lock_registration(db, registration_id)
    if not user:
        profile()  # Guest grants are confined to the synthetic guest flow.
    actor = await policy.fresh(db, user.id) if user else None
    person = await db.get(ParticipantModel, reg.participant_id, populate_existing=True)
    owner = bool(actor and person and person.user_id == actor.id)
    participant = owner and actor.role.value == 'user'
    guest_actor = None
    if not owner:
        if actor:
            await policy.authorize_staff(db, event, actor.id, owner=True)
        else:
            guest_actor = await reg_access(db, event, reg, None, request, staff=False)
    # An existing booking grant represents this guest, never the staff operator.
    if change and not (participant or guest_actor):
        policy.fail('FORBIDDEN', 403)
    work = await policy.workflow(db, event)
    can_edit = bool(participant or guest_actor) and editable(event, work) and reg.status in {Status.pending, Status.waiting}
    key = 'auto-consent:' + reg.id
    row = await policy.state(db, key)
    if change:
        if not can_edit:
            policy.fail('INVALID_TRANSITION')
        check_version(row, change)
        row = await policy.put(db, key, 'auto_consent',
                               {'auto_confirm': change.auto_confirm, 'participant_id': reg.participant_id,
                                'user_id': actor.id if participant else None,
                                'registration_id': reg.id,
                                'consent_source': 'account' if participant else 'guest',
                                'recorded_by': actor.id if participant else guest_actor,
                                'event_start': policy.iso(policy.dt(event.start_time)),
                                'recorded_at': policy.iso()}, event.id)
    setting = await policy.state(db, 'auto-policy:' + event.public_id)
    metadata = await alloc.meta(db, reg, False)
    offer, expired = await alloc.offer_status(db, event, work, reg, metadata)
    value = {'version': version(row), 'editable': can_edit,
             'allow_auto_confirm': alloc.permits_auto(event, setting),
             'auto_confirm': alloc.has_consent(event, reg, person, row),
             'offer': offer, 'offer_expired': expired,
             'confirmation_method': metadata.data.get('confirmation_method') if reg.status == Status.approved else None}
    if change:
        await db.commit()
    return value


@router.get('/registrations/{registration_id}')
async def read_preference(registration_id: str, request: Request, db=Depends(get_async_db),
                          user=Depends(get_optional_current_user)):
    return await preference(db, registration_id, user, request)


@router.put('/registrations/{registration_id}')
async def set_preference(registration_id: str, change: Preference, request: Request,
                         db=Depends(get_async_db), user=Depends(get_optional_current_user)):
    return await preference(db, registration_id, user, request, change)


@rollback_write
async def decide(db, offer_id, decision, env, user, request):
    try:
        env.check()
    except ValueError:
        policy.fail('INVALID_INPUT', 422)
    if env.data:
        policy.fail('INVALID_INPUT', 422)
    if not user:
        profile()
    key = 'offer:' + offer_id
    row = await policy.state(db, key)
    if not row:
        policy.fail('NOT_FOUND', 404)
    event, reg = await lock_registration(db, row.data['registration_id'])
    actor = await reg_access(db, event, reg, user, request, staff=False)
    row = await policy.state(db, key)
    # Same operation fingerprint and receipt as the Journey decision endpoint.
    path = f'offers/{offer_id}/{decision}'
    previous, _ = await operation_old(db, env, actor, path)
    if previous:
        return previous
    if not alloc.active_offer(row, policy.now()):
        policy.fail('OFFER_EXPIRED')
    expect(row, env)
    await alloc.resolve_offer(db, event, reg, row, decision, user.id if user else None)
    await policy.bump(db, event)
    return await receipt(db, env, actor, path, 'offer_' + decision, offer_id, row,
                         {'registration_id': reg.id, 'status': reg.status.value}, event)


@router.post('/offers/{offer_id}/{decision}')
async def decide_offer(offer_id: str, decision: Literal['accept', 'decline'], env: Envelope,
                       request: Request, db=Depends(get_async_db), user=Depends(get_optional_current_user)):
    return await decide(db, offer_id, decision, env, user, request)
