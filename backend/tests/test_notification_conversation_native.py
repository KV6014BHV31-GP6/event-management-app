"""Verify the owned outbox join with the actual PostgreSQL JSON operator."""
from src.journey import allocation
from src.journey.router import Envelope, new_application
from src.journey.waitlist import decide
from src.notifications.service import NotificationService
from src.users.models import UserModel, UserRoleEnum
from tests.test_journey import envelope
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


async def test_native_participant_replies_follow_owned_offer_receipts(setup_native):
    sessions, actors, events, stamp = setup_native
    async with sessions() as db:
        first_owner, recipient = [await db.get(UserModel, actor.id) for actor in actors[:2]]
        first_owner.role = recipient.role = UserRoleEnum.user
        event, next_event = events[:2]
        first, _ = await new_application(db, event, form('FIRST-' + stamp), first_owner)
        waiting, _ = await new_application(db, event, form('WAIT-' + stamp), recipient)
        other, _ = await new_application(db, next_event, form('WAIT-' + stamp), recipient)
        await allocation.allocate(db, event, first, event.organizer_id)
        await allocation.allocate(db, event, waiting, event.organizer_id)
        await allocation.cancel(db, event, first, first_owner.id)
        offer, = await allocation.offers(db, event)
        await db.commit()

        receipt = await decide(db, offer.data['id'], 'accept',
                               Envelope.model_validate(envelope({}, offer.version)), recipient, None)
        assert receipt['effects']['status'] == 'approved'
        expected = [{'action': 'accept', 'at': offer.data['settled_at'],
                     'offer_id': offer.data['id'], 'registration_id': waiting.id}]

    async with sessions() as db:
        service = NotificationService()
        assert await service.participant_replies(db, recipient.id) == expected
        assert await service.participant_replies(db, recipient.id, waiting.id) == expected
        assert await service.participant_replies(db, recipient.id, other.id) == []
        assert await service.participant_replies(db, first_owner.id) == []
