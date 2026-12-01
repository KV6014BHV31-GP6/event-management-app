"""Regression coverage for the Demo admission, correction and slot contracts."""
from datetime import timedelta
from secrets import token_urlsafe
from uuid import uuid4

from sqlalchemy import select

from src.core.config import settings
from src.events.models import EventModel
from src.infrastructure.scheduler import reconcile_waitlist_job
from src.journey.models import JourneyState
from src.journey.policy import dt, iso, state
from src.participants.models import ParticipantModel
from src.registrations.models import RegistrationModel, RegistrationStatusEnum as Status
from tests.conftest import TestingSessionLocal
from tests.test_demo_readiness import FORM, auth
from tests.test_journey import envelope
from tests.test_journey_acceptance_edges import clock_at, send
from tests.test_journey_attribution import PREFIX, add_registration, seed_event, store_fingerprint
from tests.test_phase2 import batch, route


def detail_path(reg_id):
    return f'{PREFIX}/registrations/{reg_id}'


async def read_registration(client, reg_id, headers):
    response = await client.get(detail_path(reg_id), headers=headers)
    assert response.status_code == 200
    return response.json()


async def mutate_registration(client, reg_id, action, headers, data):
    current = await read_registration(client, reg_id, headers)
    return await client.post(detail_path(reg_id) + '/' + action, headers=headers,
                             json=envelope(data, current['version']))


async def test_assisted_guest_accepts_same_offer_after_intake_closes(client, db_session, monkeypatch):
    case = await seed_event(db_session, monkeypatch)
    public = case['event'].public_id
    organizer = auth(case['users']['owner'])
    leader = auth(case['users']['one'])
    event = await db_session.get(EventModel, case['event'].id)
    event.offline_quota = 1
    booked = (await add_registration(db_session, case, Status.approved)).id
    await db_session.commit()
    form = {**FORM, 'national_id': 'SYNTH-OFFLINE-OFFER'}
    synced = await client.post(route(public), headers=leader, json=batch(form))
    item = synced.json()['items'][0]
    assert item['outcome'] == 'accepted' and item['registration_status_at_recording'] == 'pending'
    reg_id = item['registration_id']

    work = await state(db_session, 'event:' + public)
    work.data = {**work.data, 'registration_closes_at': iso(case['clock'] - timedelta(minutes=1))}
    await db_session.commit()
    closed = await client.post(route(public), headers=leader, json=batch({**form, 'national_id': 'AFTER-CUTOFF'}))
    assert closed.json()['items'][0]['code'] == 'EVENT_CLOSED'
    view = await read_registration(client, reg_id, organizer)
    assert 'approve' in view['allowed_actions']
    pending = await mutate_registration(client, reg_id, 'review', organizer, {'decision': 'approve'})
    assert pending.json()['effects']['status'] == 'waiting'
    freed = await mutate_registration(client, booked, 'cancel', organizer, {})
    assert freed.json()['effects']['status'] == 'cancelled'
    offer = (await read_registration(client, reg_id, organizer))['offer']
    assert offer['registration_id'] == reg_id
    target = f"{PREFIX}/offers/{offer['id']}/accept"
    decision = envelope({}, offer['version'])
    assert (await client.post(target, headers=leader, json=decision)).status_code == 403

    challenge_url = PREFIX + '/guest-access/challenges'
    claims = {'registration_id': reg_id, 'phone': form['phone'], 'purpose': 'manage_booking'}
    assert (await client.post(challenge_url, json={**claims, 'phone': 'WRONG'})).status_code == 403
    challenge = (await client.post(challenge_url, json=claims)).json()
    challenge_url += '/' + challenge['challenge_id']
    capability = {'X-Demo-Challenge': challenge['demo_access_token']}
    preview = (await client.get(challenge_url + '/demo-message', headers=capability)).json()
    verified = (await client.post(challenge_url + '/verify', headers=capability,
                                  json={'code': preview['code']})).json()
    assert verified['registration_id'] == reg_id and not verified['phone_ownership_verified']
    grant = {'X-Guest-Grant': verified['grant_token']}
    assert (await client.get(detail_path(booked), headers=grant)).status_code == 403
    assert 'accept_offer' in (await read_registration(client, reg_id, grant))['allowed_actions']
    accepted = await client.post(target, headers=grant, json=decision)
    assert accepted.json()['effects'] == {'registration_id': reg_id, 'status': 'approved'}
    assert (await client.post(target, headers=grant, json=decision)).json() == accepted.json()
    assert (await read_registration(client, reg_id, grant))['booking_state'] == 'confirmed'
    assert (await read_registration(client, reg_id, organizer))['registration']['event_public_id'] == public


async def test_waitlist_job_expires_and_refills_once(client, db_session, monkeypatch):
    case = await seed_event(db_session, monkeypatch)
    clock_at(monkeypatch, case['clock'])
    event = await db_session.get(EventModel, case['event'].id)
    event.offline_quota = 1
    first = await add_registration(db_session, case, Status.waiting)
    second = await add_registration(db_session, case, Status.waiting)
    second.waitlisted_at += timedelta(seconds=1)
    first_id, second_id = first.id, second.id
    await db_session.commit()
    assert (await send(client, db_session, case, 'offers/reconcile', {})).status_code == 200
    initial = (await read_registration(client, first_id, auth(case['users']['owner'])))['offer']
    version = (await state(db_session, 'event:' + event.public_id)).version
    await db_session.commit()
    clock_at(monkeypatch, dt(initial['expires_at']))
    await reconcile_waitlist_job(TestingSessionLocal)
    promoted = await read_registration(client, second_id, auth(case['users']['owner']))
    assert promoted['booking_state'] == 'offered' and promoted['offer']['registration_id'] == second_id
    assert (await state(db_session, 'offer:' + initial['id'])).data['state'] == 'expired'
    assert (await state(db_session, 'event:' + event.public_id)).version == version + 1
    after = await store_fingerprint(db_session)
    await db_session.commit()
    await reconcile_waitlist_job(TestingSessionLocal)
    assert await store_fingerprint(db_session) == after


async def test_correction_retains_files_and_requires_confirmation_for_removal(client, db_session, monkeypatch, tmp_path):
    case = await seed_event(db_session, monkeypatch)
    monkeypatch.setattr(settings, 'PRIVATE_UPLOAD_DIR', str(tmp_path))
    member = auth(case['users']['user'])
    organizer = auth(case['users']['owner'])
    upload = await client.post('/api/v2/files', headers=member, data={'purpose': 'supporting_document'},
                               files={'file': ('synthetic.pdf', b'%PDF-1.7\nSynthetic', 'application/pdf')})
    file_id = upload.json()['id']
    applied = await client.post(f"{PREFIX}/events/{case['event'].public_id}/applications", headers=member,
                                json=envelope({'source': {'kind': 'direct'}, 'application': {**FORM, 'file_ids': [file_id]}}))
    reg_id = applied.json()['resource_id']
    assert (await mutate_registration(client, reg_id, 'review', organizer, {'decision': 'approve'})).status_code == 200
    retained = await mutate_registration(client, reg_id, 'correction', organizer,
                                         {'phone': 'SYNTHETIC88', 'file_ids': [file_id], 'note': 'Contact updated'})
    assert retained.json()['effects']['status'] == 'approved'
    before = await read_registration(client, reg_id, organizer)
    assert before['registration']['supporting_documents'][0]['id'] == file_id
    assert before['correction_history'][0]['note'] == 'Contact updated'
    refused = await mutate_registration(client, reg_id, 'correction', member, {'file_ids': [], 'note': 'Removal'})
    assert refused.json()['detail']['code'] == 'RE_REVIEW_CONFIRMATION_REQUIRED'
    assert await read_registration(client, reg_id, organizer) == before
    removed = await mutate_registration(client, reg_id, 'correction', member,
                                        {'file_ids': [], 'note': 'Removal', 'confirm_re_review': True})
    assert removed.json()['effects']['status'] == 'pending'
    after = await read_registration(client, reg_id, organizer)
    assert after['registration']['supporting_documents'] == []
    assert after['correction_history'][-1]['note'] == 'Removal' and after['correction_history'][-1]['re_review']
    assert (await client.get('/api/v1/me/registrations/' + reg_id, headers=member)).json()['event_title']
    assert (await client.get('/api/v1/me/registrations/' + reg_id, headers=auth(case['users']['foreign']))).status_code == 404
    clock_at(monkeypatch, case['clock'] + timedelta(hours=1))
    assert 'correct' not in (await read_registration(client, reg_id, member))['allowed_actions']
    after_end = await mutate_registration(client, reg_id, 'correction', member, {'note': 'Late correction'})
    assert after_end.json()['detail']['code'] == 'EVENT_CLOSED'


async def test_reschedule_validates_and_normal_edit_moves_checkin(client, db_session, monkeypatch):
    case = await seed_event(db_session, monkeypatch)
    event = await db_session.get(EventModel, case['event'].id)
    work = await state(db_session, 'event:' + event.public_id)
    policy = dict(work.data['policy'])
    start = dt(event.start_time) + timedelta(hours=4)
    end = dt(event.end_time) + timedelta(hours=4)
    before = await store_fingerprint(db_session)
    invalid = await send(client, db_session, case, 'postpone', {
        'start_time': iso(start), 'end_time': iso(end), 'notice': 'Synthetic notice',
        'registration_closes_at': iso(dt(work.data['registration_opens_at']) - timedelta(seconds=1)),
        'checkin_opens_at': iso(start), 'checkin_closes_at': iso(end),
    })
    assert invalid.status_code == 422 and invalid.json()['detail']['field'] == 'registration_closes_at'
    assert await store_fingerprint(db_session) == before
    edited = await send(client, db_session, case, 'edit', {'event': {'start_time': iso(start), 'end_time': iso(end)}})
    assert edited.status_code == 200
    details = (await client.get(f"{PREFIX}/events/{case['event'].public_id}",
                                headers=auth(case['users']['owner']))).json()
    assert dt(details['event']['start_time']) == start
    for field in ('checkin_opens_at', 'checkin_closes_at'):
        assert dt(details['policy'][field]) == dt(policy[field]) + timedelta(hours=4)
    reg = (await add_registration(db_session, case, Status.approved)).id
    await db_session.commit()
    arrival = {'registration_id': reg, 'attendance_operation_id': str(uuid4()), 'device_id': 'demo'}
    assert (await send(client, db_session, case, 'attendance/intents', arrival)).json()['detail']['code'] == 'WINDOW_CLOSED'
    clock_at(monkeypatch, start)
    assert (await send(client, db_session, case, 'attendance/intents', arrival)).status_code == 200
    assert (await send(client, db_session, case, 'attendance', arrival)).json()['effects']['state'] == 'arrived'


async def test_conflicting_offline_contact_guides_same_leader_without_overwrite(client, db_session, monkeypatch):
    case = await seed_event(db_session, monkeypatch)
    leader = auth(case['users']['one'])
    first = route(case['event'].public_id)
    second = route(case['other_event'].public_id)
    form = {**FORM, 'national_id': 'OFFLINE-SAME-PERSON', 'phone': 'SYNTHETIC00'}
    assert (await client.post(first, headers=leader, json=batch(form))).json()['items'][0]['outcome'] == 'accepted'
    changed = batch({**form, 'phone': 'SYNTHETIC11', 'address': 'Changed demo value'})
    conflict = (await client.post(second, headers=leader, json=changed)).json()['items'][0]
    assert conflict['code'] == 'IDENTITY_CONFLICT' and conflict['registration_id'] is None
    assert set(conflict['conflict_fields']) == {'phone', 'address'} and 'verify' in conflict['guidance'].lower()
    still = await db_session.scalar(select(ParticipantModel).where(ParticipantModel.national_id == form['national_id']))
    assert still.phone == form['phone'] and still.address == form.get('address')
    assert (await client.post(second, headers=leader, json=batch(form))).json()['items'][0]['outcome'] == 'accepted'


async def test_legacy_event_ended_readback_and_admission(client, db_session, monkeypatch):
    case = await seed_event(db_session, monkeypatch)
    event = await db_session.get(EventModel, case['event'].id)
    public = event.public_id
    await db_session.delete(await db_session.get(JourneyState, 'event:' + public))
    event.start_time = case['clock'] - timedelta(hours=3)
    event.end_time = case['clock'] - timedelta(hours=1)
    await db_session.commit()
    url = '/api/v1/events/' + public
    event_view = (await client.get(url)).json()
    assert event_view['workflow'] is None and event_view['registration_state'] == 'ended'
    denied = await client.post(url + '/registrations', json=FORM)
    assert denied.status_code == 400 and denied.json()['detail']['code'] == 'EVENT_CLOSED'
    synced = await client.post(route(public), headers=auth(case['users']['one']), json=batch(FORM))
    assert synced.json()['items'][0]['code'] == 'EVENT_CLOSED'
    assert await db_session.scalar(select(RegistrationModel.id).where(RegistrationModel.event_id == event.id)) is None


async def test_anonymous_application_key_recovery_expires_without_duplicate_release(client, db_session, monkeypatch):
    case = await seed_event(db_session, monkeypatch)
    public = case['event'].public_id
    clock_at(monkeypatch, case['clock'])
    data = {'source': {'kind': 'direct'}, 'application': {**FORM, 'national_id': 'RECOVERY-WINDOW'}}
    request = envelope(data)
    key_headers = {'X-Application-Key': token_urlsafe(32)}
    apply_url = f'{PREFIX}/events/{public}/applications'
    initial = await client.post(apply_url, json=request, headers=key_headers)
    assert initial.status_code == 200
    read_url = f"{PREFIX}/receipts/{initial.json()['operation_id']}"
    assert (await client.get(read_url, headers=key_headers)).json() == initial.json()
    clock_at(monkeypatch, case['clock'] + timedelta(hours=24))
    for response in (await client.get(read_url, headers=key_headers),
                     await client.post(apply_url, json=request, headers=key_headers)):
        assert response.status_code == 410 and response.json()['detail']['code'] == 'RECOVERY_EXPIRED'
    assert (await read_registration(client, initial.json()['resource_id'], auth(case['users']['owner'])))['booking_state'] == 'pending'


async def test_signup_and_login_agree_on_utf8_password_bytes(client):
    url = '/api/v1/users'
    invalid = await client.post(url, json={'username': 'byte_example', 'password': '12345678901'})
    assert invalid.status_code == 422
    credentials = {'username': 'byte_example', 'password': '樣本密碼'}
    assert (await client.post(url, json=credentials)).status_code == 201
    assert (await client.post('/api/v1/auth/login', json=credentials)).status_code == 200
