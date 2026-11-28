"""Authenticated ASGI tests with fresh receipt reads and real stored document bytes."""
from hashlib import sha256
from uuid import uuid4
from sqlalchemy import func, select
from src.events.models import EventModel
from src.journey.policy import put, state
from src.phase2.models import AssetModel, OfflineDocumentModel, RegistrationDocumentModel
from src.registrations.models import RegistrationModel
from tests.test_demo_readiness import actors, auth, FORM, PUBLIC


async def test_scoped_document_recovery_and_association(client, db_session, actors):
    submission, operation = str(uuid4()), str(uuid4())
    other_submission = str(uuid4())
    event_root = '/api/v2/events/' + PUBLIC
    path = f'{event_root}/offline-submissions/{submission}/documents/{operation}'
    first = b'%PDF-1.4\nSynthetic selected B'
    files = {'file': ('sample-B.pdf', first, 'application/pdf')}
    headers = {name: auth(user) for name, user in actors.items()}
    leader = headers['leader']
    event = await db_session.scalar(select(EventModel).where(EventModel.public_id == PUBLIC))
    assignment_key = f'leader:{PUBLIC}:{actors["leader"].id}'
    await put(db_session, assignment_key, 'leader', {'active': True}, event.id)
    await db_session.commit()
    assert (await client.get(path, headers=leader)).status_code == 404
    # Discard the PUT response body. Recovery starts with a separate authenticated GET.
    assert (await client.put(path, headers=leader, files=files)).status_code == 200
    response = await client.get(path, headers=leader)
    assert response.status_code == 200
    receipt = response.json()
    assert receipt['sha256'] == sha256(first).hexdigest()
    assert (receipt['event_public_id'], receipt['operation_id'], receipt['client_submission_id']) == (PUBLIC, operation, submission)
    assert (await client.put(path, headers=leader, files=files)).json() == receipt
    changed = {'file': ('sample-B.pdf', first[:-1] + b'C', 'application/pdf')}
    assert (await client.put(path, headers=leader, files=changed)).status_code == 409
    assert (await client.get(path)).status_code == 401
    assert (await client.get(path, headers=headers['org'])).status_code == 403
    assert (await client.get(path.replace(PUBLIC, 'E'*20+'2'), headers=leader)).status_code == 403
    assert (await client.get(path.replace(submission, other_submission), headers=leader)).status_code == 409
    content = receipt['file']['url']
    assert (await client.get(content, headers=headers['a'])).status_code == 403
    assert (await client.get(content, headers=headers['org'])).status_code == 403
    assignment = await state(db_session, assignment_key)
    assignment.data = {'active': False}
    await db_session.commit()
    assert (await client.get(path, headers=leader)).status_code == 403
    assert (await client.put(path, headers=leader, files=files)).status_code == 403
    assert (await client.get(content, headers=leader)).status_code == 403
    assignment = await state(db_session, assignment_key)
    assignment.data = {'active': True}
    await db_session.commit()
    app = {k: v for k, v in FORM.items() if k != 'income_band_code'}
    app['file_ids'] = [receipt['file']['id']]
    batch = {'contract_version': 'rose.offline-sync.v2', 'batch_id': str(uuid4()), 'items': [
        {'client_submission_id': other_submission, 'application': app},
        {'client_submission_id': submission, 'application': app},
    ]}
    batches = event_root + '/offline-batches'
    assert (await client.post(batches, headers=leader, json=batch)).status_code == 200
    saved = (await client.get(batches + '/' + batch['batch_id'], headers=leader)).json()
    assert (await client.post(batches, headers=leader, json=batch)).json() == saved
    assert [item['code'] for item in saved['items']] == ['FILE_NOT_OWNED', 'RECORDED']
    reg_id = saved['items'][1]['registration_id']
    assert (await client.get(content, headers=headers['org'])).content == first
    for other in ('a', 'other'):
        denied = await client.get(content, headers=headers[other])
        assert denied.status_code == 403 and first not in denied.content
    assert (await client.get('/api/v1/registrations/'+reg_id, headers=headers['org'])).json()['income_band_code'] is None
    for model in (AssetModel, OfflineDocumentModel, RegistrationDocumentModel, RegistrationModel):
        assert await db_session.scalar(select(func.count()).select_from(model)) == 1
    assignment = await state(db_session, assignment_key)
    assignment.data = {'active': False}
    await db_session.commit()
    assert (await client.get(batches + '/' + batch['batch_id'], headers=leader)).status_code == 403
    assert (await client.post(batches, headers=leader, json=batch)).status_code == 403
