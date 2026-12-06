"""Opt-in PostgreSQL allocation races with one real transaction per ASGI request."""
import asyncio
from datetime import timedelta

import pytest
import ulid
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select, text

from src.core.database import get_async_db
from src.events.models import EventModel
from src.infrastructure.scheduler import reconcile_waitlist_job
from src.journey import policy
from src.journey.models import JourneyOperation, JourneyState
from src.journey.router import new_application
from src.main import app
from src.registrations.models import RegistrationModel
from src.reminders.service import ReminderService
from src.users.models import UserModel, UserRoleEnum
from tests.test_adaptive_waitlist import API, allow, consent, view
from tests.test_demo_readiness import auth
from tests.test_journey import envelope
from tests.test_phase2_native import setup_native, form


@pytest.fixture
async def native(setup_native, monkeypatch):
    sessions, staff, events, _ = setup_native
    people = dict(owner=staff[2], leader=staff[0])
    monkeypatch.setenv('NU_DEMO_PROFILE', 'synthetic')
    monkeypatch.setenv('NU_DEMO_NAMESPACE', 'native_')
    monkeypatch.setenv('NU_DEMO_OWNER_IDS', staff[2].id)
    async with sessions.begin() as db:
        for name in ('jo', 'noor', 'casey', 'late'):
            identifier = str(ulid.ULID())
            people[name] = UserModel(id=identifier, username=identifier[-16:],
                                     role=UserRoleEnum.user, password_hash='unusable-fixture')
            db.add(people[name])
        for index, event in enumerate(events[:2]):
            row = await db.get(EventModel, event.id)
            row.start_time = policy.now() + timedelta(days=10 if index == 0 else 3)
            row.end_time = row.start_time + timedelta(hours=2)
            row.offline_quota = 1
            if index == 0:
                await policy.put(db, 'event:' + row.public_id, 'event', {
                    'state': 'published', 'timezone': 'Asia/Hong_Kong',
                    'registration_opens_at': policy.iso(policy.now() - timedelta(days=1)),
                    'registration_closes_at': policy.iso(row.start_time),
                    'policy': {'offer_minutes': 30, 'checkin_closes_at': policy.iso(row.end_time)},
                }, row.id)

    async def connection():
        async with sessions() as db:
            yield db

    monkeypatch.setitem(app.dependency_overrides, get_async_db, connection)
    async with AsyncClient(transport=ASGITransport(app=app), base_url='http://test') as client:
        yield sessions, client, people, events


async def prepare(native, event, *, auto=True, first=False):
    sessions, client, people, _ = native
    ids = {}
    async with sessions.begin() as db:
        for name in ('jo', 'noor', 'casey', 'late'):
            reg, _ = await new_application(db, event, form(people[name].id), people[name])
            ids[name] = reg.id
    for name in ('jo', 'noor', 'casey'):
        response = await approve(client, ids[name], people['owner'])
        assert response.json()['status'] == ('approved' if name == 'jo' else 'waiting')
    if auto:
        assert (await allow(client, people['owner'], event)).status_code == 200
    for name in (('noor', 'casey') if first else ('casey',)):
        assert (await consent(client, people[name], ids[name])).status_code == 200
    return ids


def approve(client, rid, owner):
    return client.post(f'/api/v1/registrations/{rid}/approve', headers=auth(owner))


def cancel(client, rid, actor):
    return client.post(f'/api/v1/me/registrations/{rid}/cancel', headers=auth(actor))


def decide(client, hold, actor, action='accept', payload=None, prefix=API):
    return client.post(f"{prefix}/offers/{hold['id']}/{action}", headers=auth(actor),
                       json=payload or envelope({}, hold['version']))


async def race(sessions, event, *requests, before_unlock=None):
    """Require actual PG lock contention before changing state or releasing the event."""
    async with sessions() as blocker:
        await blocker.scalar(select(EventModel.id).where(EventModel.id == event.id).with_for_update())
        attempts = asyncio.gather(*requests)
        try:
            async with asyncio.timeout(10):
                while True:
                    # Later arrivals can wait on a tuple lock held by an earlier waiter.
                    blocked = await blocker.scalar(text("""
                        WITH RECURSIVE chain(pid) AS (
                          SELECT pg_backend_pid()
                          UNION
                          SELECT a.pid FROM chain c JOIN pg_stat_activity a
                            ON c.pid = ANY(pg_blocking_pids(a.pid))
                        ) SELECT count(*) - 1 FROM chain
                    """))
                    if blocked >= len(requests):
                        break
                    await blocker.execute(text('SELECT pg_stat_clear_snapshot()'))
                    await asyncio.sleep(.01)
            if before_unlock:
                await before_unlock(blocker)
            await blocker.commit()
            responses = await asyncio.wait_for(attempts, 15)
            print(f'PG blocked={blocked}, statuses={[r.status_code for r in responses]}')
            return responses
        finally:
            if not attempts.done():
                attempts.cancel()
                await asyncio.gather(attempts, return_exceptions=True)


async def inspect(sessions, event, ids, wanted):
    """Read durable state independently of HTTP projections and allocator counts."""
    async with sessions() as db:
        rows = (await db.scalars(select(RegistrationModel).where(
            RegistrationModel.event_id == event.id))).all()
        states = (await db.scalars(select(JourneyState).where(
            JourneyState.event_id == event.id).order_by(JourneyState.key))).all()
        current = await db.get(EventModel, event.id)
        active = [s.data for s in states if s.kind == 'offer' and s.data['state'] == 'offered']
        held = {s['registration_id'] for s in active}
        assert len(held) == len(active)
        assert held <= {r.id for r in rows if r.status.value == 'waiting'}
        for pool in ('online', 'offline'):
            approved = sum(r.status.value == 'approved' and
                           (r.channel.value == 'online') == (pool == 'online') for r in rows)
            assert approved + sum(h['pool'] == pool for h in active) <= getattr(current, pool + '_quota')
        for name, status in wanted.items():
            reg = next(r for r in rows if r.id == ids[name])
            assert ('held' if reg.id in held else reg.status.value) == status
        notices = [s.data for s in states if s.kind == 'outbox']
        assert all(n['external_delivery'] is False for n in notices)
        for notice in notices:
            if notice['kind'] == 'scheduled_reminder':
                days = int(notice['reminder_type'][:-1])
                assert policy.dt(notice['scheduled_at']) == current.start_time - timedelta(days=days)
        return {name: [n for n in notices if n['registration_id'] == rid] for name, rid in ids.items()}


def messages(outbox, kind):
    return [n['delivery_status'] for n in outbox if n['kind'] == kind]


def reminders(outbox):
    return sorted((n['reminder_type'], n['delivery_status']) for n in outbox
                  if n['kind'] == 'scheduled_reminder')


async def test_native_fifo_duplicate_release_vs_new_review_and_cross_api_replay(native):
    sessions, client, people, events = native
    event = events[0]
    ids = await prepare(native, event)
    responses = await race(sessions, event, cancel(client, ids['jo'], people['jo']),
                           cancel(client, ids['jo'], people['jo']),
                           approve(client, ids['late'], people['owner']))
    assert all(r.status_code == 200 for r in responses)
    notices = await inspect(sessions, event, ids, dict(jo='cancelled', noor='held',
                                                       casey='waiting', late='waiting'))
    assert messages(notices['jo'], 'cancellation') == ['pending']
    assert reminders(notices['jo']) == [('1d', 'cancelled'), ('7d', 'cancelled')]
    assert messages(notices['noor'], 'waitlist_offer') == ['pending']
    assert reminders(notices['noor']) == []
    hold = (await view(client, people['noor'], ids['noor']))['offer']
    payload = envelope({}, hold['version'])
    requests = [decide(client, hold, people['noor'], payload=payload, prefix=prefix)
                for prefix in (API, '/api/v2/operations', API)]
    responses = await race(sessions, event, *requests)
    assert all(r.status_code == 200 and r.json() == responses[0].json() for r in responses)
    assert (await decide(client, hold, people['casey'], payload=payload)).status_code == 403
    assert (await decide(client, hold, people['noor'], 'decline', payload)).status_code == 409
    async with sessions() as db:
        assert (await db.get(JourneyOperation, payload['operation_id'])).receipt == responses[0].json()
    notices = await inspect(sessions, event, ids, dict(noor='approved', casey='waiting', late='waiting'))
    assert messages(notices['noor'], 'waitlist_offer') == ['cancelled']
    assert messages(notices['noor'], 'confirmation') == ['pending']
    assert reminders(notices['noor']) == [('1d', 'pending'), ('7d', 'pending')]


@pytest.mark.parametrize('change', ['deadline', 'review', 'disabled'])
async def test_native_accept_refreshes_after_lock_and_jobs_refill_once(native, change):
    sessions, client, people, events = native
    event = events[0]
    ids = await prepare(native, event)
    assert (await cancel(client, ids['jo'], people['jo'])).status_code == 200
    hold = (await view(client, people['noor'], ids['noor']))['offer']
    payload = envelope({}, hold['version'])

    async def invalidate(db):
        if change == 'deadline':
            row = await policy.state(db, 'offer:' + hold['id'])
            row.data = {**row.data, 'expires_at': policy.iso()}
        elif change == 'review':
            row = await policy.state(db, 'registration:' + ids['noor'])
            row.data = {**row.data, 'review': 'correction_requested'}
        else:
            await policy.put(db, 'account:' + people['noor'].id, 'account', {'enabled': False})

    response, = await race(sessions, event, decide(client, hold, people['noor'], payload=payload),
                           before_unlock=invalidate)
    assert response.status_code == (403 if change == 'disabled' else 409)
    await asyncio.gather(reconcile_waitlist_job(sessions), reconcile_waitlist_job(sessions))
    async with sessions() as db:
        assert not await db.get(JourneyOperation, payload['operation_id'])
        saved = await policy.state(db, 'offer:' + hold['id'])
        assert saved.data['state'] == ('expired' if change == 'deadline' else 'invalidated')
    notices = await inspect(sessions, event, ids, dict(noor='waiting', casey='approved'))
    assert messages(notices['noor'], 'waitlist_offer') == ['cancelled']
    assert messages(notices['noor'], 'confirmation') == []
    assert reminders(notices['noor']) == []
    assert messages(notices['casey'], 'waitlist_confirmed') == ['pending']
    assert reminders(notices['casey']) == [('1d', 'pending'), ('7d', 'pending')]


async def test_native_parallel_policies_and_simultaneous_accept_decline(native):
    sessions, client, people, (managed, legacy, _) = native
    direct = await prepare(native, legacy, first=True)
    offered = await prepare(native, managed, auto=False, first=True)
    results = await asyncio.gather(*(cancel(client, ids['jo'], people['jo']) for ids in (direct, offered)))
    assert [r.status_code for r in results] == [200, 200]
    auto = (await inspect(sessions, legacy, direct, dict(noor='approved', casey='waiting')))['noor']
    assert messages(auto, 'waitlist_confirmed') == ['pending']
    assert reminders(auto) == [('1d', 'pending')]
    assert messages(auto, 'waitlist_offer') == []
    hold = (await view(client, people['noor'], offered['noor']))['offer']
    accept, decline = await race(sessions, managed, decide(client, hold, people['noor']),
                                 decide(client, hold, people['noor'], 'decline'))
    assert sorted([accept.status_code, decline.status_code]) == [200, 409]
    expected = dict(noor='approved', casey='waiting') if accept.is_success else dict(noor='cancelled', casey='held')
    notices = await inspect(sessions, managed, offered, expected)
    assert messages(notices['noor'], 'confirmation') == (['pending'] if accept.is_success else [])
    assert messages(notices['casey'], 'waitlist_offer') == (['pending'] if decline.is_success else [])
    assert (await inspect(sessions, legacy, direct, dict(noor='approved')))['noor'] == auto


async def test_native_outbox_interruption_rolls_back_and_same_operation_recovers(native, monkeypatch):
    sessions, client, people, events = native
    event = events[0]
    ids = await prepare(native, event)
    assert (await cancel(client, ids['jo'], people['jo'])).status_code == 200
    hold = (await view(client, people['noor'], ids['noor']))['offer']
    payload = envelope({}, hold['version'])
    original = ReminderService.create_reminders_for_approved_registration

    async def interrupted(*args):
        await original(*args)
        raise RuntimeError('synthetic interruption')

    with monkeypatch.context() as patch:
        patch.setattr(ReminderService, 'create_reminders_for_approved_registration', interrupted)
        with pytest.raises(RuntimeError, match='synthetic interruption'):
            await decide(client, hold, people['noor'], payload=payload)
    async with sessions() as db:
        assert not await db.get(JourneyOperation, payload['operation_id'])
    notices = (await inspect(sessions, event, ids, dict(noor='held', casey='waiting')))['noor']
    assert messages(notices, 'waitlist_offer') == ['pending']
    assert messages(notices, 'confirmation') == [] and reminders(notices) == []
    assert (await decide(client, hold, people['noor'], payload=payload)).status_code == 200
    notices = (await inspect(sessions, event, ids, dict(noor='approved', casey='waiting')))['noor']
    assert messages(notices, 'confirmation') == ['pending']
    assert reminders(notices) == [('1d', 'pending'), ('7d', 'pending')]


async def test_native_revoke_vs_release_uses_committed_choice(native):
    sessions, client, people, events = native
    event = events[0]
    ids = await prepare(native, event, first=True)
    revoked, released = await race(sessions, event,
                                    consent(client, people['noor'], ids['noor'], False, 1),
                                    cancel(client, ids['jo'], people['jo']))
    assert released.status_code == 200 and revoked.status_code in (200, 409)
    result = await view(client, people['noor'], ids['noor'])
    if revoked.is_success:
        assert result['auto_confirm'] is False and result['offer']
        assert result['confirmation_method'] is None
    else:
        assert result['auto_confirm'] is True and not result['offer']
        assert result['confirmation_method'] == 'automatic'
    await inspect(sessions, event, ids, dict(casey='waiting', noor='held' if revoked.is_success else 'approved'))


@pytest.mark.parametrize('mode', ['quota', 'account'])
async def test_native_parallel_pool_release_and_leader_reservation(native, mode):
    sessions, client, people, events = native
    event = events[0]
    ids = await prepare(native, event, first=True)
    base = f'/api/v2/operations/events/{event.public_id}/leaders'
    async with sessions() as db:
        version = (await policy.workflow(db, event)).version
    assignment = await client.post(base, headers=auth(people['owner']), json=envelope(
        {'leader_id': people['leader'].id, 'reserved_quota': 1}, version))
    assert assignment.status_code == 200
    # Earlier unrelated offline booking cannot borrow this leader's reserved place.
    for name, actor in (('reserved', 'leader'), ('general', 'owner'), ('backup', 'leader')):
        async with sessions.begin() as db:
            booking, _ = await new_application(db, event, form(str(ulid.ULID())), people[actor])
            ids[name] = booking.id
        response = await approve(client, ids[name], people['owner'])
        assert response.json()['status'] == ('approved' if name == 'reserved' else 'waiting')

    def release_offline(name):
        return client.post(f'/api/v2/registrations/{ids[name]}/cancel', headers=auth(people['owner']))

    responses = await race(sessions, event, cancel(client, ids['jo'], people['jo']), release_offline('reserved'))
    assert all(r.status_code == 200 for r in responses)
    notices = await inspect(sessions, event, ids, dict(jo='cancelled', noor='approved', casey='waiting',
                                                       reserved='cancelled', general='waiting', backup='held'))
    assert messages(notices['noor'], 'waitlist_confirmed') == ['pending']
    assert messages(notices['backup'], 'waitlist_offer') == ['pending']
    assert (await release_offline('backup')).status_code == 200
    await inspect(sessions, event, ids, dict(general='waiting', backup='cancelled'))
    # No active offers now. Returning this reservation frees a general offline place.
    if mode == 'quota':
        response = await client.post(base + '/' + people['leader'].id, headers=auth(people['owner']),
                                     json=envelope({'reserved_quota': 0}, assignment.json()['resource_version']))
    else:
        async with sessions.begin() as db:
            leader = await db.get(UserModel, people['leader'].id)
            leader.username = 'native_' + leader.id[-12:]
            await policy.put(db, 'account:' + leader.id, 'account', {'enabled': True})
        response = await client.post(f'/api/v2/operations/accounts/{leader.id}/access',
                                     headers=auth(people['owner']), json=envelope({'enabled': False}, 1))
    assert response.status_code == 200
    await reconcile_waitlist_job(sessions)
    notices = await inspect(sessions, event, ids, dict(general='held', noor='approved', casey='waiting'))
    assert messages(notices['general'], 'waitlist_offer') == ['pending']


async def test_native_walkin_does_not_jump_waiter_between_expiry_and_scheduler(native):
    sessions, client, people, events = native
    event, owner = events[0], people['owner']
    ids = {}
    async with sessions.begin() as db:
        row = await db.get(EventModel, event.id)
        row.start_time = policy.now() + timedelta(minutes=5)
        row.end_time = row.start_time + timedelta(hours=2)
        work = await policy.workflow(db, row)
        work.data = {**work.data, 'registration_closes_at': policy.iso(row.start_time),
                     'policy': {'checkin_opens_at': policy.iso(policy.now() - timedelta(minutes=5)),
                                'checkin_closes_at': policy.iso(row.end_time), 'offer_minutes': 30}}
        for name in ('first', 'second', 'third'):
            reg, _ = await new_application(db, row, form(str(ulid.ULID())), owner)
            ids[name] = reg.id
    for name, rid in ids.items():
        assert (await approve(client, rid, owner)).json()['status'] == ('approved' if name == 'first' else 'waiting')
    released = await client.post(f"/api/v2/registrations/{ids['first']}/cancel", headers=auth(owner))
    assert released.status_code == 200
    hold = (await view(client, owner, ids['second']))['offer']
    async with sessions.begin() as db:
        row = await policy.state(db, 'offer:' + hold['id'])
        row.data = {**row.data, 'expires_at': policy.iso()}
        version = (await policy.workflow(db, event)).version
    walkin = await client.post(f'/api/v2/operations/events/{event.public_id}/walkins', headers=auth(owner),
                              json=envelope({'application': form(str(ulid.ULID())),
                                             'eligibility_confirmed': True, 'eligibility_note': 'synthetic'}, version))
    assert walkin.status_code == 409
    await reconcile_waitlist_job(sessions)
    notices = await inspect(sessions, event, ids, dict(first='cancelled', second='waiting', third='held'))
    assert messages(notices['second'], 'offer_expired') == ['pending']
    assert messages(notices['third'], 'waitlist_offer') == ['pending']


async def test_native_quota_shrink_vs_accept_protects_hold_and_confirmation(native):
    sessions, client, people, events = native
    event = events[0]
    ids = await prepare(native, event)
    assert (await cancel(client, ids['jo'], people['jo'])).status_code == 200
    hold = (await view(client, people['noor'], ids['noor']))['offer']
    async with sessions() as db:
        version = (await policy.workflow(db, event)).version
    shrink = client.post(f'/api/v2/operations/events/{event.public_id}/edit', headers=auth(people['owner']),
                         json=envelope({'event': {'online_quota': 0}}, version))
    refused, accepted = await race(sessions, event, shrink, decide(client, hold, people['noor']))
    assert refused.status_code == 409 and accepted.status_code == 200
    assert refused.json()['detail']['code'] in ('CAPACITY_UNAVAILABLE', 'STALE_VERSION')
    notices = await inspect(sessions, event, ids, dict(noor='approved', casey='waiting'))
    assert messages(notices['noor'], 'confirmation') == ['pending']
