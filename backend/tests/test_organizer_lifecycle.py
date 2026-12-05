"""Synthetic ASGI regressions for quota commitments and event lifecycle."""
from datetime import timedelta
from uuid import uuid4

import pytest

from src.journey.policy import iso, put, state
from src.registrations.models import RegistrationStatusEnum as Status
from tests.test_demo_readiness import auth
from tests.test_journey import envelope
from tests.test_journey_acceptance_edges import clock_at, send
from tests.test_journey_attribution import PREFIX, add_registration, seed_event


@pytest.fixture
async def case(db_session, monkeypatch):
    data = await seed_event(db_session, monkeypatch)
    data['url'] = PREFIX + '/events/' + data['event'].public_id
    data['headers'] = auth(data['users']['owner'])
    return data


async def get(client, case, suffix):
    response = await client.get(case['url'] + '/' + suffix, headers=case['headers'])
    assert response.status_code == 200
    return response.json()


async def post(client, case, path, data, version=1):
    return await client.post(path, headers=case['headers'], json=envelope(data, version))


async def test_occupied_plus_unused_reservations(client, db_session, case):
    for _ in range(4):
        await add_registration(db_session, case, status=Status.approved)
    await db_session.commit()
    assert (await send(client, db_session, case, 'edit', {'event': {'offline_quota': 8}})).status_code == 200
    for name, status in [('one', 200), ('two', 409)]:
        path = case['url'] + '/leaders/' + case['users'][name].id
        assert (await post(client, case, path, {'reserved_quota': 4})).status_code == status
    assert (await send(client, db_session, case, 'edit', {'event': {'offline_quota': 7}})).status_code == 409
    quota = (await get(client, case, 'stats'))['quota']['offline']
    assert (quota['capacity'], quota['approved'], quota['reserved_remaining']) == (8, 4, 4)


async def test_disabled_assignment_and_reenable(client, db_session, case):
    leader = case['users']['one'].id
    path = case['url'] + '/leaders/' + leader
    await put(db_session, 'account:' + leader, 'account', {'enabled': True})
    await db_session.commit()
    assigned = (await post(client, case, path, {'reserved_quota': 4})).json()
    access = PREFIX + '/accounts/' + leader + '/access'
    assert (await post(client, case, access, {'enabled': False})).status_code == 200
    referral = PREFIX + '/referrals/' + assigned['effects']['referral_code']
    assert (await client.get(referral)).json()['active'] is False
    assert (await get(client, case, 'stats'))['quota']['offline']['allocatable'] == 4
    assert (await post(client, case, path, {'active': False}, assigned['resource_version'])).status_code == 200
    assert (await post(client, case, access, {'enabled': True}, 2)).status_code == 200
    other_referral = PREFIX + '/referrals/' + case['other_event'].public_id + '-one'
    assert (await client.get(other_referral)).json()['active'] is False


def schedule(start):
    return {'start_time': iso(start), 'end_time': iso(start + timedelta(hours=1)),
            'registration_closes_at': iso(start), 'checkin_opens_at': iso(start),
            'checkin_closes_at': iso(start + timedelta(minutes=20)), 'notice': 'Synthetic change'}


async def test_expired_postponement_can_be_rescheduled(client, db_session, case, monkeypatch):
    async def postpone(days):
        return await send(client, db_session, case, 'postpone', schedule(case['clock'] + timedelta(days=days)))
    assert (await postpone(-1)).status_code == 422
    assert (await postpone(1)).status_code == 200
    clock_at(monkeypatch, case['clock'] + timedelta(days=2))
    assert (await send(client, db_session, case, 'resume', {'notice': 'Resume'})).status_code == 409
    assert (await postpone(3)).status_code == 200
    assert (await send(client, db_session, case, 'resume', {'notice': 'Resume'})).status_code == 200


@pytest.mark.parametrize('mode', ['draft', 'postponed'])
async def test_unpublished_cannot_finalize(client, db_session, case, monkeypatch, mode):
    work = await state(db_session, 'event:' + case['event'].public_id)
    work.data = {**work.data, 'state': mode}
    await db_session.commit()
    clock_at(monkeypatch, case['clock'] + timedelta(days=1))
    assert 'EVENT_NOT_PUBLISHED' in (await get(client, case, 'closeout'))['blockers']
    data = {'attendance_reconciled': True, 'no_unregistered_local_actions': True}
    assert (await send(client, db_session, case, 'closeout', data)).status_code == 409
    assert await state(db_session, 'closeout:' + case['event'].public_id) is None


@pytest.mark.parametrize('change', ['edit', 'postpone', 'cancel'])
async def test_approval_invalidated_on_event_change(client, db_session, case, change):
    path = case['url'] + '/promotion'
    assert (await post(client, case, path, {'text': 'Synthetic old hall'}, 0)).status_code == 200
    assert (await post(client, case, path + '/approve', {})).status_code == 200
    data = {'edit': {'event': {'location': 'New hall'}}, 'cancel': {'reason': 'Synthetic'},
            'postpone': schedule(case['clock'] + timedelta(days=1))}
    assert (await send(client, db_session, case, change, data[change])).status_code == 200
    promo = await get(client, case, 'promotion')
    assert promo['state'] == 'draft' and promo['approved_text'] is None
    assert promo['flyer_data']['text'] is None and promo['version'] > 2
    if change != 'edit':
        assert promo['paused']
        assert (await post(client, case, path + '/approve', {}, promo['version'])).status_code == 409


async def test_checkin_cutoff_and_end_preserve_no_show(client, db_session, case, monkeypatch):
    pending = (await add_registration(db_session, case)).id
    approved = (await add_registration(db_session, case, status=Status.approved)).id
    work = await state(db_session, 'event:' + case['event'].public_id)
    work.data = {**work.data, 'policy': {**work.data['policy'], 'checkin_closes_at': iso(case['clock'])}}
    await db_session.commit()
    for reg, action, suffix, data, hours in [(pending, 'approve', 'review', {'decision': 'approve'}, 0),
                                             (approved, 'cancel', 'cancel', {}, 1)]:
        clock_at(monkeypatch, case['clock'] + timedelta(hours=hours))
        path = PREFIX + '/registrations/' + reg
        view = (await client.get(path, headers=case['headers'])).json()
        assert action not in view['allowed_actions']
        assert (await post(client, case, path + '/' + suffix, data, view['version'])).status_code == 409
    assert (await send(client, db_session, case, 'cancel', {'reason': 'Late'})).status_code == 409
    assert (await get(client, case, 'closeout'))['totals']['no_show'] == 1


async def test_legacy_patch_preserves_live_hold(client, db_session, case):
    reg = await add_registration(db_session, case, status=Status.waiting)
    await put(db_session, 'offer:' + str(uuid4()), 'offer', {
        'state': 'offered', 'registration_id': reg.id, 'pool': 'offline',
        'expires_at': iso(case['clock'] + timedelta(minutes=20))}, case['event'].id)
    await db_session.delete(await state(db_session, 'event:' + case['event'].public_id))
    await db_session.commit()
    response = await client.patch('/api/v1/events/' + case['event'].public_id,
                                  headers=case['headers'], json={'offline_quota': 0, 'online_quota': 8})
    assert response.status_code == 409 and response.json()['detail']['code'] == 'CAPACITY_UNAVAILABLE'
