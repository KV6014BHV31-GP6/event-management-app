"""Verify the owned outbox join with the actual PostgreSQL JSON operator."""
from src.journey.router import new_application
from src.notifications.service import NotificationService
from src.users.models import UserModel, UserRoleEnum
from tests.test_phase2_native import form, setup_native


async def test_native_participant_outbox_join_filters_other_owners(setup_native):
    sessions, actors, events, stamp = setup_native
    async with sessions() as db:
        people = [await db.get(UserModel, actor.id) for actor in actors[:2]]
        for person in people:
            person.role = UserRoleEnum.user
        own, _ = await new_application(db, events[0], form('OWN-' + stamp), people[0])
        other, _ = await new_application(db, events[0], form('OTHER-' + stamp), people[1])
        await new_application(db, events[0], form('GUEST-' + stamp), None)
        await db.commit()

    async with sessions() as db:
        service = NotificationService()
        result = await service.participant_conversation(db, people[0].id)
        assert [m['registration_id'] for m in result] == [own.id]
        assert result[0]['template'] == 'registration_submitted'
        assert result[0]['cta']['kind'] == 'view_booking'
        assert await service.participant_conversation(db, people[0].id, other.id) == []
