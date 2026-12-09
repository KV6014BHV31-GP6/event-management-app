"""Guest-owned waitlist consent through the existing booking grant, on isolated ASGI/SQLite."""
import hashlib
from datetime import timedelta

import pytest

from src.events.models import EventModel
from src.journey import policy
from tests.test_adaptive_waitlist import setup, allow, check_notices
from tests.test_demo_readiness import FORM, auth
from tests.test_journey import envelope

API = '/api/v2/waitlist'
OPS = '/api/v2/operations'


@pytest.fixture
async def guest_queue(client, db_session, setup):
    event, _, actors = setup
    row = await db_session.get(EventModel, event.id)
    row.offline_quota = 1
    await db_session.commit()
    ids = {}
    for name in ('jo', 'noor', 'casey'):
        submitted = await client.post(OPS + '/events/' + event.public_id + '/applications',
                                      headers=auth(actors['org']),
                                      json=envelope({'application': {
                                          **FORM, 'first_name': name, 'national_id': 'GUEST-' + name},
                                          'source': {'kind': 'direct'}}))
        assert submitted.status_code == 200, submitted.text
        rid = submitted.json()['resource_id']
        initial = (await client.get(OPS + '/registrations/' + rid, headers=auth(actors['org']))).json()
        assert initial['registration']['channel'] == 'offline'
        approved = await client.post(OPS + '/registrations/' + rid + '/review',
                                     headers=auth(actors['org']),
                                     json=envelope({'decision': 'approve'}, initial['version']))
        assert approved.status_code == 200, approved.text
        ids[name] = rid
    return event, actors, ids


async def grant(client, rid):
    challenges = OPS + '/guest-access/challenges'
    requested = await client.post(challenges, json={
        'registration_id': rid, 'phone': FORM['phone'], 'purpose': 'manage_booking'})
    assert requested.status_code == 200, requested.text
    challenge = requested.json()
    path = challenges + '/' + challenge['challenge_id']
    headers = {'X-Demo-Challenge': challenge['demo_access_token']}
    message = await client.get(path + '/demo-message', headers=headers)
    assert message.status_code == 200, message.text
    verified = await client.post(path + '/verify', headers=headers, json={'code': message.json()['code']})
    assert verified.status_code == 200, verified.text
    return {'X-Guest-Grant': verified.json()['grant_token']}


async def preference(client, rid, headers):
    response = await client.get(API + '/registrations/' + rid, headers=headers)
    assert response.status_code == 200, response.text
    assert response.headers['cache-control'] == 'no-store'
    return response.json()


async def choose(client, rid, headers, value=True, version=0):
    return await client.put(API + '/registrations/' + rid, headers=headers,
                            json={'expected_version': version, 'auto_confirm': value})


async def release(client, actors, rid):
    current = (await client.get(OPS + '/registrations/' + rid, headers=auth(actors['org']))).json()
    result = await client.post(OPS + '/registrations/' + rid + '/cancel', headers=auth(actors['org']),
                               json=envelope({}, current['version']))
    assert result.status_code == 200, result.text


async def test_offline_guest_can_opt_in_and_confirm_without_account(client, db_session, guest_queue):
    event, actors, ids = guest_queue
    headers = await grant(client, ids['noor'])
    before = await preference(client, ids['noor'], headers)
    assert before['editable'] is True and before['auto_confirm'] is False
    saved = await choose(client, ids['noor'], headers)
    assert saved.status_code == 200 and saved.json()['auto_confirm'] is True
    record = await policy.state(db_session, 'auto-consent:' + ids['noor'])
    assert record.data['consent_source'] == 'guest'
    assert record.data['registration_id'] == ids['noor'] and record.data['user_id'] is None
    assert 'grant_token' not in record.data
    assert (await allow(client, actors['org'], event)).status_code == 200
    await release(client, actors, ids['jo'])
    after = await preference(client, ids['noor'], headers)
    assert after['confirmation_method'] == 'automatic' and after['offer'] is None
    assert after['editable'] is False
    quota = (await client.get('/api/v1/events/' + event.public_id)).json()['quota']
    assert quota['offline']['approved'] == quota['offline']['capacity'] == 1
    assert quota['online']['approved'] == 0
    await check_notices(db_session, ids['noor'], 'waitlist_confirmed')


@pytest.mark.parametrize('denial', ['missing', 'wrong_registration', 'expired', 'organizer', 'leader', 'other_user'])
async def test_guest_consent_never_bypasses_booking_authority(client, db_session, guest_queue, denial):
    _, actors, ids = guest_queue
    if denial == 'missing':
        headers = {}
    elif denial == 'wrong_registration':
        headers = await grant(client, ids['casey'])
    else:
        headers = await grant(client, ids['noor'])
    if denial == 'expired':
        key = 'grant:' + hashlib.sha256(headers['X-Guest-Grant'].encode()).hexdigest()
        record = await policy.state(db_session, key)
        record.data = {**record.data, 'expires_at': policy.iso(policy.now() - timedelta(seconds=1))}
        await db_session.commit()
    elif denial in {'organizer', 'leader', 'other_user'}:
        # Supplying a guest capability alongside staff/another user's login
        # does not silently switch the caller's identity.
        actor = {'organizer': 'org', 'leader': 'leader', 'other_user': 'casey'}[denial]
        headers.update(auth(actors[actor]))
    denied = await choose(client, ids['noor'], headers)
    assert denied.status_code == 403, denied.text
    assert await policy.state(db_session, 'auto-consent:' + ids['noor']) is None


@pytest.mark.parametrize('change', ['revoked', 'rescheduled', 'legacy_null', 'different_registration'])
async def test_guest_consent_requires_current_explicit_binding(client, db_session, guest_queue, change):
    event, actors, ids = guest_queue
    headers = await grant(client, ids['noor'])
    assert (await choose(client, ids['noor'], headers)).status_code == 200
    assert (await allow(client, actors['org'], event)).status_code == 200
    if change == 'revoked':
        assert (await choose(client, ids['noor'], headers, False, 1)).status_code == 200
        assert (await choose(client, ids['noor'], headers, True, 1)).status_code == 409
    elif change == 'rescheduled':
        row = await db_session.get(EventModel, event.id)
        row.start_time += timedelta(minutes=15)
        await db_session.commit()
    else:
        record = await policy.state(db_session, 'auto-consent:' + ids['noor'])
        value = dict(record.data)
        if change == 'legacy_null':
            value.pop('consent_source')
            value.pop('registration_id')
        else:
            value['registration_id'] = ids['casey']
        record.data = value
        await db_session.commit()
    await release(client, actors, ids['jo'])
    result = await preference(client, ids['noor'], headers)
    assert result['auto_confirm'] is False and result['confirmation_method'] is None
    assert result['offer']['pool'] == 'offline'


async def test_guest_opt_in_preserves_fifo_and_decline_refills(client, guest_queue):
    event, actors, ids = guest_queue
    noor = await grant(client, ids['noor'])
    casey = await grant(client, ids['casey'])
    assert (await choose(client, ids['casey'], casey)).status_code == 200
    assert (await allow(client, actors['org'], event)).status_code == 200
    await release(client, actors, ids['jo'])
    first = await preference(client, ids['noor'], noor)
    second = await preference(client, ids['casey'], casey)
    assert first['offer'] and second['offer'] is None and second['confirmation_method'] is None
    offer = first['offer']
    declined = await client.post(API + '/offers/' + offer['id'] + '/decline',
                                  headers=noor, json=envelope({}, offer['version']))
    assert declined.status_code == 200, declined.text
    promoted = await preference(client, ids['casey'], casey)
    assert promoted['confirmation_method'] == 'automatic' and promoted['offer'] is None
