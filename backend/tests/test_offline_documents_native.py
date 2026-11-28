from uuid import uuid4
import ulid
import pytest
from sqlalchemy import select
from src.events.models import EventModel
from src.journey.policy import put, state
from src.registrations.models import RegistrationModel
from src.users.models import UserModel, UserRoleEnum
from tests.test_journey_native import journey_native, invoke
from tests.test_phase2_native import setup_native, form, payload, send, native_evidence


@pytest.mark.parametrize('first_route', ['online', 'assisted'])
async def test_online_and_assisted_distinct_ids_one_identity_one_place(journey_native, first_route):
    sessions, actors, event, _ = journey_native
    leader, _, organizer = actors
    identity = 'SYN-' + event.public_id
    online_id, assisted_id = str(uuid4()), str(uuid4())
    ref = 'REF-' + event.public_id
    async with sessions() as db:
        target = await db.get(EventModel, event.id)
        target.online_quota = target.offline_quota = 2
        account = UserModel(id=str(ulid.ULID()), username='p'+uuid4().hex[:16],
                            role=UserRoleEnum.user, password_hash='unused-test')
        db.add(account)
        key = f'leader:{event.public_id}:{leader.id}'
        await put(db, key, 'leader', dict(active=True, reserved_quota=0, leader_id=leader.id), event.id)
        await put(db, 'referral:'+ref, 'referral', {'assignment':key}, event.id)
        await db.commit()
    async def submit_online():
        return await invoke(sessions, 'events/'+event.public_id+'/applications', account,
            {'application':form(identity), 'source':{'kind':'leader_referral','referral_code':ref}}, operation=online_id)
    async def submit_assisted():
        result = await send(sessions, event, leader, payload(identity, submission_id=assisted_id))
        return result['items'][0]
    if first_route == 'online':
        online = await submit_online()
        reg_id = online['resource_id']
        item = await submit_assisted()
        duplicate = item['code']
        assert item['outcome'] == 'duplicate' and duplicate == 'ALREADY_REGISTERED' and item['registration_id'] is None
    else:
        item = await submit_assisted()
        assert item['outcome'] == 'accepted' and item['registration_status_at_recording'] == 'pending'
        reg_id = item['registration_id']
        online = await submit_online()
        duplicate = online['code']
        assert online['error'] == 409 and duplicate == 'IMMUTABLE_CONFLICT'
    result = await invoke(sessions, 'registrations/'+reg_id+'/review', organizer,
                          {'decision':'approve','reason':''}, 1)
    assert result['effects']['status'] == 'approved'
    async with sessions() as db:
        rows = list((await db.scalars(select(RegistrationModel).where(RegistrationModel.event_id == event.id))).all())
        assert [r.id for r in rows if r.national_id == identity] == [reg_id]
        approved = [r for r in rows if r.status.value == 'approved']
        expected_pool = 'online' if first_route == 'online' else 'offline'
        assert len(approved) == 1 and approved[0].id == reg_id and approved[0].channel.value == expected_pool
        assert approved[0].income_band_code is None
        meta = await state(db, 'registration:'+reg_id)
        if first_route == 'online':
            assert meta.data['attributed_leader_id'] == leader.id and meta.data['source_kind'] == 'leader_referral'
        else:
            assert meta.data['attributed_leader_id'] is None and meta.data['source_kind'] == 'unknown'
    native_evidence('cross-route-'+first_route, dict(online_operation=online_id, assisted_operation=assisted_id,
        event=event.public_id, registration=reg_id, initial_online=2, initial_offline=2,
        duplicate=duplicate, confirmed_online=int(expected_pool=='online'), confirmed_offline=int(expected_pool=='offline'),
        income=None, referral=meta.data['source_kind']))
