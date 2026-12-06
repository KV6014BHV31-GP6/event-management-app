import ulid

from src.participants.models import ParticipantModel
from src.phase2.models import AssetModel, RegistrationDocumentModel
from src.registrations.models import RegistrationModel
from tests.test_adaptive_waitlist import setup, queue, release
from tests.test_demo_readiness import FORM, auth
from tests.test_journey import envelope


OPS = '/api/v2/operations'
CHALLENGES = OPS + '/guest-access/challenges'


async def test_pending_legacy_cancel_uses_displayed_version(client, setup):
    _, event, actors = setup
    owner = auth(actors['jo'])
    create = '/api/v1/events/' + event.public_id + '/registrations'
    rid = (await client.post(create, headers=owner, json=FORM)).json()['id']
    url = OPS + '/registrations/' + rid
    view = (await client.get(url, headers=owner)).json()
    assert view['allowed_actions'] == ['cancel']
    body = envelope({}, view['version'])
    assert (await client.post(url + '/cancel', headers=owner, json=body)).status_code == 200
    assert (await client.get(url, headers=owner)).json()['booking_state'] == 'cancelled'


async def test_legacy_offer_requires_booking_owner(client, setup):
    _, event, actors = setup
    ids = await queue(client, actors, event)
    await release(client, actors, ids)
    rid = ids['noor']
    url = OPS + '/registrations/' + rid
    owner = auth(actors['noor'])
    view = (await client.get(url, headers=owner)).json()
    assert 'accept_offer' in view['allowed_actions']
    assert (await client.get(url, headers=auth(actors['casey']))).status_code == 403
    offer = view['offer']
    accept = OPS + '/offers/' + offer['id'] + '/accept'
    body = envelope({}, offer['version'])
    assert (await client.post(accept, headers=auth(actors['org']), json=body)).status_code == 403
    assert (await client.post(accept, headers=owner, json=body)).status_code == 200
    assert (await client.get(url, headers=owner)).json()['booking_state'] == 'confirmed'


async def test_legacy_guest_scope_files_and_link_revocation(client, db_session, setup):
    _, event, actors = setup
    db = db_session
    create = '/api/v1/events/' + event.public_id + '/registrations'
    first = (await client.post(create, headers=auth(actors['jo']), json=FORM)).json()['id']
    rid = (await client.post(create, json={**FORM, 'national_id': 'TEST-GUEST'})).json()['id']
    for registration in (first, rid):
        assert (await client.post('/api/v1/registrations/' + registration + '/approve',
                                  headers=auth(actors['org']))).status_code == 200
    await release(client, actors, {'jo': first})
    file_id = str(ulid.ULID())
    db.add(AssetModel(id=file_id, name='private.pdf', size=1, purpose='supporting_document',
                      mime_type='application/pdf', owner_id=actors['org'].id, storage_key=file_id))
    await db.flush()
    db.add(RegistrationDocumentModel(registration_id=rid, file_id=file_id, position=0))
    await db.commit()
    url = OPS + '/registrations/' + rid
    body = dict(registration_id=rid, phone=FORM['phone'], purpose='manage_booking')
    assert (await client.post(CHALLENGES, json={**body, 'phone': 'wrong'})).status_code == 403
    challenge = (await client.post(CHALLENGES, json=body)).json()
    path = CHALLENGES + '/' + challenge['challenge_id']
    headers = {'X-Demo-Challenge': challenge['demo_access_token']}
    code = (await client.get(path + '/demo-message', headers=headers)).json()['code']
    grant = (await client.post(path + '/verify', headers=headers, json={'code': code})).json()
    guest = {'X-Guest-Grant': grant['grant_token']}
    response = await client.get(url, headers=guest)
    assert response.headers['cache-control'] == 'no-store'
    view = response.json()
    assert view['registration']['supporting_documents'] == []
    assert file_id not in str(view)
    assert (await client.get('/api/v2/files/' + file_id + '/content', headers=guest)).status_code == 401
    assert (await client.get(OPS + '/registrations/' + first, headers=guest)).status_code == 403
    offer = view['offer']
    accept = OPS + '/offers/' + offer['id'] + '/accept'
    command = envelope({}, offer['version'])
    assert (await client.post(accept, headers=guest, json=command)).status_code == 200
    reg = await db.get(RegistrationModel, rid)
    person = await db.get(ParticipantModel, reg.participant_id)
    person.user_id = actors['noor'].id
    await db.commit()
    assert (await client.get(url, headers=guest)).status_code == 403
    assert (await client.post(accept, headers=guest, json=command)).status_code == 403
    assert (await client.post(CHALLENGES, json=body)).status_code == 403
    owner = auth(actors['noor'])
    linked = (await client.get(url, headers=owner)).json()
    assert linked['booking_state'] == 'confirmed'
    assert (await client.post(url + '/cancel', headers=owner,
                              json=envelope({}, linked['version']))).status_code == 200
