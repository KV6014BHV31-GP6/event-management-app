"""Real ASGI decisions against synthetic SQLite; native lock tests are separate."""
from datetime import timedelta
from types import SimpleNamespace

import pytest
import ulid
from sqlalchemy import select

from src.events.models import EventModel
from src.infrastructure.scheduler import reconcile_waitlist_job
from src.journey import policy
from src.journey.models import JourneyState
from src.users.models import UserModel, UserRoleEnum
from tests.conftest import TestingSessionLocal
from tests.test_demo_readiness import FORM, auth
from tests.test_journey import envelope
from tests.test_journey_attribution import seed_event


API = '/api/v2/waitlist'


@pytest.fixture
async def setup(db_session, monkeypatch):
    db = db_session
    case = await seed_event(db, monkeypatch)
    actors = {'org': case['users']['owner'], 'jo': case['users']['user'],
              'leader': case['users']['one'], 'foreign': case['users']['foreign']}
    for name in ('noor', 'casey'):
        user = UserModel(id=str(ulid.ULID()), username='test_' + name, role=UserRoleEnum.user,
                         password_hash='synthetic-only')
        db.add(user)
        actors[name] = SimpleNamespace(id=user.id, username=user.username)
    for key in ('event', 'other_event'):
        event = await db.get(EventModel, case[key].id)
        event.online_quota = 1  # Offline capacity must never absorb an online waiter.
        event.start_time = policy.now() + timedelta(days=10)
        event.end_time = event.start_time + timedelta(hours=1)
        work = await policy.workflow(db, event)
        if key == 'event':
            work.data = {**work.data, 'policy': {**work.data['policy'],
                         'checkin_closes_at': policy.iso(event.end_time)}}
        else:
            await db.delete(work)
    await db.commit()
    return case['event'], case['other_event'], actors


async def queue(client, actors, event):
    ids = {}
    for name in ('jo', 'noor', 'casey'):
        reg = await client.post(f'/api/v1/events/{event.public_id}/registrations',
                                headers=auth(actors[name]), json={**FORM, 'national_id': 'TEST-' + name})
        assert reg.status_code == 201
        ids[name] = reg.json()['id']
        decision = await client.post('/api/v1/registrations/' + ids[name] + '/approve', headers=auth(actors['org']))
        assert decision.json()['status'] == ('approved' if name == 'jo' else 'waiting')
    return ids


async def consent(client, actor, rid, value=True, version=0):
    return await client.put(f'{API}/registrations/{rid}', headers=auth(actor),
                            json={'auto_confirm': value, 'expected_version': version})


async def allow(client, actor, event):
    return await client.put(f'{API}/events/{event.public_id}', headers=auth(actor),
                            json={'allow_auto_confirm': True, 'expected_version': 0})


async def view(client, actor, rid):
    response = await client.get(f'{API}/registrations/{rid}', headers=auth(actor))
    assert response.status_code == 200 and response.headers['cache-control'] == 'no-store'
    return response.json()


async def release(client, actors, ids):
    response = await client.post('/api/v1/me/registrations/' + ids['jo'] + '/cancel', headers=auth(actors['jo']))
    assert response.json()['status'] == 'cancelled'


async def check_notices(db, rid, kind):
    notices = (await db.scalars(select(JourneyState).where(
        JourneyState.kind == 'outbox', JourneyState.data['registration_id'].as_string() == rid))).all()
    assert sum(row.data['kind'] == kind for row in notices) == 1
    assert sorted(row.data['reminder_type'] for row in notices
                  if row.data['kind'] == 'scheduled_reminder') == ['1d', '7d']


async def test_managed_v1_submission_creates_one_private_pending_notice(client, setup):
    event, _, actors = setup
    path = f'/api/v1/events/{event.public_id}/registrations'
    headers = auth(actors['jo'])
    submission = {**FORM, 'national_id': 'TEST-PENDING-NOTICE'}
    created = await client.post(path, headers=headers, json=submission)
    assert created.status_code == 201 and created.json()['status'] == 'pending'
    duplicate = await client.post(path, headers=headers, json=submission)
    assert duplicate.status_code == 400
    conversation = '/api/v2/notifications/whatsapp'
    params = {'registration_id': created.json()['id']}
    own = await client.get(conversation, headers=headers, params=params)
    assert own.status_code == 200 and own.headers['cache-control'] == 'no-store'
    message, = own.json()['messages']
    assert message['template'] == 'registration_submitted'
    assert message['registration_status'] == 'pending' and message['external_delivery'] is False
    foreign = await client.get(conversation, headers=auth(actors['casey']), params=params)
    assert foreign.status_code == 200 and foreign.json()['messages'] == foreign.json()['replies'] == []


@pytest.mark.parametrize('direct', [0, 1])
async def test_parallel_events_independent_policy_and_offer_receipt(client, db_session, setup, direct):
    managed, legacy, actors = setup
    events = (managed, legacy)
    queues = [await queue(client, actors, event) for event in events]
    assert (await allow(client, actors['org'], events[direct])).status_code == 200
    for ids in queues:
        assert (await consent(client, actors['noor'], ids['noor'])).status_code == 200
        await release(client, actors, ids)
    automatic = queues[direct]['noor']
    result = await view(client, actors['noor'], automatic)
    assert result['confirmation_method'] == 'automatic' and result['offer'] is None
    await check_notices(db_session, automatic, 'waitlist_confirmed')
    offered = queues[1-direct]['noor']
    result = await view(client, actors['noor'], offered)
    assert result['confirmation_method'] is None
    offer = result['offer']
    # Changing policy cannot convert an existing held offer.
    assert (await allow(client, actors['org'], events[1-direct])).status_code == 200
    await reconcile_waitlist_job(TestingSessionLocal)
    assert (await view(client, actors['noor'], offered))['offer'] == offer
    path = '/offers/' + offer['id'] + '/accept'
    data = envelope({}, offer['version'])
    assert (await client.post(API + path, headers=auth(actors['org']), json=data)).status_code == 403
    accepted = await client.post(API + path, headers=auth(actors['noor']), json=data)
    assert accepted.status_code == 200
    replay_prefix = '/api/v2/operations' if direct else API
    assert (await client.post(replay_prefix + path, headers=auth(actors['noor']), json=data)).json() == accepted.json()
    assert (await view(client, actors['noor'], offered))['confirmation_method'] == 'accepted'
    await check_notices(db_session, offered, 'confirmation')


@pytest.mark.parametrize('outcome', ['decline', 'expiry', 'disabled'])
async def test_revocation_preserves_fifo_then_refills(client, db_session, setup, outcome):
    _, event, actors = setup
    ids = await queue(client, actors, event)
    assert (await allow(client, actors['org'], event)).status_code == 200
    for name in ('noor', 'casey'):
        assert (await consent(client, actors[name], ids[name])).status_code == 200
    assert (await consent(client, actors['noor'], ids['noor'], False, 1)).status_code == 200
    assert (await consent(client, actors['noor'], ids['noor'], True, 1)).status_code == 409
    await release(client, actors, ids)
    offer = (await view(client, actors['noor'], ids['noor']))['offer']
    assert offer['pool'] == 'online'
    assert (await view(client, actors['casey'], ids['casey']))['confirmation_method'] is None
    path = API + '/offers/' + offer['id']
    if outcome == 'decline':
        response = await client.post(path + '/decline', headers=auth(actors['noor']), json=envelope({}, 1))
        assert response.json()['effects']['status'] == 'cancelled'
    else:
        if outcome == 'expiry':
            record = await policy.state(db_session, 'offer:' + offer['id'])
            record.data = {**record.data, 'expires_at': policy.iso()}
        else:
            await policy.put(db_session, 'account:' + actors['noor'].id, 'account', {'enabled': False})
        await db_session.commit()
        await reconcile_waitlist_job(TestingSessionLocal)
    assert (await client.post(path + '/accept', headers=auth(actors['noor']),
                              json=envelope({}, 1))).status_code in {403, 409}
    assert (await view(client, actors['casey'], ids['casey']))['confirmation_method'] == 'automatic'
    await check_notices(db_session, ids['casey'], 'waitlist_confirmed')


async def test_scope_strict_consent_and_stale_schedule(client, db_session, setup):
    event, _, actors = setup
    ids = await queue(client, actors, event)
    for name in ('jo', 'org', 'leader', 'foreign'):
        assert (await consent(client, actors[name], ids['noor'])).status_code == 403
    for name in ('noor', 'foreign', 'leader'):
        assert (await allow(client, actors[name], event)).status_code == 403
    assert (await consent(client, actors['noor'], ids['noor'], 'true')).status_code == 422
    assert (await consent(client, actors['noor'], ids['noor'])).status_code == 200
    assert (await allow(client, actors['org'], event)).status_code == 200
    changed = await db_session.get(EventModel, event.id)
    changed.start_time += timedelta(minutes=15)
    await db_session.commit()
    await release(client, actors, ids)
    result = await view(client, actors['noor'], ids['noor'])
    assert result['auto_confirm'] is False and result['offer']


@pytest.mark.parametrize('prefix', [API, '/api/v2/operations'])
async def test_accept_rechecks_capacity_and_rolls_back_hold(client, db_session, setup, prefix):
    event, _, actors = setup
    ids = await queue(client, actors, event)
    await release(client, actors, ids)
    offer = (await view(client, actors['noor'], ids['noor']))['offer']
    # Simulate inconsistent old data written outside the normal quota guards.
    row = await db_session.get(EventModel, event.id)
    row.online_quota = 0
    await db_session.commit()
    denied = await client.post(prefix + '/offers/' + offer['id'] + '/accept',
                               json=envelope({}, 1), headers=auth(actors['noor']))
    assert denied.status_code == 409 and denied.json()['detail']['code'] == 'CAPACITY_UNAVAILABLE'
    record = await policy.state(db_session, 'offer:' + offer['id'])
    assert record.data['state'] == 'offered' and record.version == 1
    assert (await policy.state(db_session, 'outbox:offer:' + offer['id'])).data['delivery_status'] == 'pending'
