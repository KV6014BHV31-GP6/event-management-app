"""Owned outbox reads and candidate allocation message lifecycles, using synthetic data."""
from datetime import timedelta
from urllib.parse import parse_qs, urlsplit

import pytest

from src.journey.models import JourneyState
from src.journey.policy import dt, iso, now, put
from src.notifications.repo import NotificationRepository
from src.notifications.service import NotificationService
from src.notifications.whatsapp_sender import DeliveryResult, SyntheticSender
from src.registrations.models import RegistrationStatusEnum
from src.reminders.service import ReminderService
from tests.test_demo_readiness import actors, auth
from tests.test_journey import P, application, envelope, managed, mutation, review
from tests.test_notifications import T, fixture_registration


CONVERSATION = '/api/v2/notifications/whatsapp'


@pytest.fixture
async def offered_booking(client, db_session, managed):
    public, people = managed
    await mutation(client, public, people['org'], 'publish', {})
    first = await application(client, public, 'TEST-OFFER-RELEASE', people['a'])
    waiting = await application(client, public, 'TEST-OFFER-RECIPIENT', people['b'])
    await review(client, first, people['org'])
    await review(client, waiting, people['org'])
    first_url = f'{P}/registrations/{first}'
    booking = await client.get(first_url, headers=auth(people['a']))
    cancel = await client.post(f'{first_url}/cancel', headers=auth(people['a']),
                               json=envelope({'reason': 'Synthetic'}, booking.json()['version']))
    assert cancel.status_code == 200, cancel.text
    response = await client.get(f'{P}/registrations/{waiting}', headers=auth(people['b']))
    assert response.status_code == 200
    offer = response.json()['offer']
    assert offer and offer['state'] == 'offered'
    row = await db_session.get(JourneyState, 'outbox:offer:' + offer['id'])
    assert row and row.data['registration_id'] == waiting
    return waiting, first, offer, row


async def test_conversation_auth_binding_and_genuine_offer(client, db_session, managed, offered_booking, monkeypatch):
    monkeypatch.delenv('NU_NOTIFICATION_FRONTEND_ORIGIN', raising=False)
    waiting, first, offer, row = offered_booking
    public, people = managed

    assert (await client.get(CONVERSATION)).status_code == 401
    assert (await client.get(CONVERSATION, headers=auth(people['org']))).status_code == 403
    assert (await client.get(CONVERSATION, headers=auth(people['leader']))).status_code == 403
    foreign = await client.get(CONVERSATION, params={'registration_id': waiting}, headers=auth(people['a']))
    assert foreign.status_code == 200 and foreign.json()['messages'] == foreign.json()['replies'] == []
    own = await client.get(CONVERSATION, headers=auth(people['b']))
    assert own.status_code == 200 and own.headers['Cache-Control'] == 'no-store'
    assert own.json()['replies'] == []
    messages = own.json()['messages']
    assert {message['registration_id'] for message in messages} == {waiting}
    assert {message['template'] for message in messages} == {
        'registration_submitted', 'registration_waitlisted', 'waitlist_promoted',
    }
    assert first != waiting
    message = next(m for m in messages if m['kind'] == 'waitlist_offer')
    assert message['id'] == row.data['id'] and message['template'] == 'waitlist_promoted'
    assert message['registration_status'] == 'waiting' and message['delivery_status'] == 'pending'
    assert message['message_source'] == 'queue_preview' and message['external_delivery'] is False
    assert message['event_timezone'] == 'Asia/Hong_Kong' and message['event_location'] == 'Synthetic hall'
    assert 'a place is on hold' in message['message'] and '(Asia/Hong_Kong)' in message['message']
    assert message['cta']['kind'] == 'review_offer'
    assert message['cta']['offer_id'] == offer['id'] and message['cta']['expires_at'] == offer['expires_at']
    assert message['cta']['offer_version'] == offer['version']
    assert message['booking_url'] == message['cta']['href']
    parts = urlsplit(message['booking_url'])
    assert not parts.netloc and parts.path == '/'
    assert parse_qs(parts.query) == {'view': ['operations'], 'event': [public], 'registration': [waiting]}
    assert {'recipient_hint', 'provider_id', 'phone', 'error_code'}.isdisjoint(message)

    await put(db_session, 'account:' + people['b'].id, 'account', {'enabled': False})
    await db_session.commit()
    assert (await client.get(CONVERSATION, headers=auth(people['b']))).status_code == 403


async def test_offer_worker_and_conversation_preserve_transport_snapshot(client, db_session, managed, offered_booking, monkeypatch):
    monkeypatch.setenv('NU_NOTIFICATION_FRONTEND_ORIGIN', 'https://booking.example')
    waiting, _, offer, row = offered_booking
    _, people = managed
    key = row.key

    class RecordingDryRun:
        messages = []

        async def send(self, *, phone_number, message):
            self.messages.append(message)
            return DeliveryResult('dry_run')

    sender = RecordingDryRun()
    service = NotificationService()
    preview = await service.outbox_view(db_session, row)
    await service.process_notification(db_session, row, sender)
    await service.process_notification(db_session, row, sender)
    assert sender.messages == [preview['payload_preview']]
    assert 'https://booking.example/?view=operations' in sender.messages[0]

    accept_url = f"{P}/offers/{offer['id']}/accept"
    payload = envelope({}, offer['version'])
    accept = await client.post(accept_url, headers=auth(people['b']), json=payload)
    assert accept.status_code == 200, accept.text
    assert (await client.post(accept_url, headers=auth(people['b']), json=payload)).json() == accept.json()
    own = await client.get(CONVERSATION, params={'registration_id': waiting}, headers=auth(people['b']))
    messages = own.json()['messages']
    earlier_offer = next(m for m in messages if m['kind'] == 'waitlist_offer')
    assert earlier_offer['delivery_status'] == 'dry_run' and earlier_offer['external_delivery'] is False
    assert earlier_offer['message_source'] == 'adapter_argument' and earlier_offer['message'] == sender.messages[0]
    assert earlier_offer['cta'] == {'kind': 'view_booking', 'href': earlier_offer['booking_url']}
    confirmation = next(m for m in messages if m['template'] == 'registration_approved')
    assert confirmation['registration_status'] == 'approved'
    settled_offer = await db_session.get(JourneyState, 'offer:' + offer['id'])
    assert own.json()['replies'] == [{
        'action': 'accept', 'at': settled_offer.data['settled_at'],
        'offer_id': offer['id'], 'registration_id': waiting,
    }]
    assert dt(earlier_offer['created_at']) <= dt(own.json()['replies'][0]['at']) <= dt(confirmation['created_at'])
    foreign = await client.get(CONVERSATION, params={'registration_id': waiting}, headers=auth(people['a']))
    assert foreign.json()['replies'] == []
    assert (await db_session.get(JourneyState, key)).data['delivery_status'] == 'dry_run'


@pytest.mark.parametrize('invalidation', ['expired', 'wrong-recipient', 'revoked'])
async def test_stale_offer_never_reaches_transport(db_session, offered_booking, invalidation):
    _, first, _, row = offered_booking
    hold = await db_session.get(JourneyState, row.key.removeprefix('outbox:'))
    clock = now()
    if invalidation == 'expired':
        clock += timedelta(hours=2)
    elif invalidation == 'wrong-recipient':
        hold.data = {**hold.data, 'registration_id': first}
    else:
        hold.data = {**hold.data, 'state': 'invalidated'}
        await NotificationRepository.cancel_offer(db_session, hold, reason='OFFER_INVALIDATED')
    await db_session.commit()

    class MustNotSend:
        calls = 0

        async def send(self, **_kwargs):
            self.calls += 1
            return DeliveryResult('dry_run')

    sender = MustNotSend()
    await NotificationService(clock=lambda: clock).process_notification(db_session, row, sender)
    assert sender.calls == 0
    assert row.data['delivery_status'] == ('expired' if invalidation == 'expired' else 'cancelled')


async def test_auto_confirmation_has_booking_cta_and_no_offer(client, managed):
    public, people = managed
    await mutation(client, public, people['org'], 'publish', {})
    first = await application(client, public, 'TEST-AUTO-RELEASE', people['a'])
    waiting = await application(client, public, 'TEST-AUTO-RECIPIENT', people['b'])
    await review(client, first, people['org'])
    await review(client, waiting, people['org'])
    allow = await client.put(f'/api/v2/waitlist/events/{public}', headers=auth(people['org']),
                             json={'expected_version': 0, 'allow_auto_confirm': True})
    assert allow.status_code == 200, allow.text
    consent = await client.put(f'/api/v2/waitlist/registrations/{waiting}', headers=auth(people['b']),
                               json={'expected_version': 0, 'auto_confirm': True})
    assert consent.status_code == 200, consent.text
    first_url = f'{P}/registrations/{first}'
    first_detail = await client.get(first_url, headers=auth(people['a']))
    cancel = await client.post(f'{first_url}/cancel', headers=auth(people['a']),
                               json=envelope({'reason': 'Synthetic'}, first_detail.json()['version']))
    assert cancel.status_code == 200, cancel.text
    response = await client.get(CONVERSATION, headers=auth(people['b']))
    assert response.json()['replies'] == []
    messages = response.json()['messages']
    assert all(m['kind'] != 'waitlist_offer' for m in messages)
    message = next(m for m in messages if m['kind'] == 'waitlist_confirmed')
    assert message['template'] == 'waitlist_confirmed' and message['registration_status'] == 'approved'
    assert 'Your booking is now confirmed.' in message['message']
    assert message['cta'] == {'kind': 'view_booking', 'href': message['booking_url']}


async def test_reminder_does_not_requeue_a_historical_claim(client, db_session, managed):
    reg, event = await fixture_registration(client, db_session, managed)
    service = ReminderService(clock=lambda: T)
    await service.create_reminders_for_approved_registration(db_session, reg.id)
    key = f'outbox:reminder:{reg.id}:{iso(dt(event.start_time))}:7d'
    row = await db_session.get(JourneyState, key)
    assert await NotificationRepository.claim(db_session, row, T)
    await NotificationRepository.mark(db_session, row, 'cancelled', cancel_requested=True)
    await db_session.commit()
    await service.create_reminders_for_approved_registration(db_session, reg.id)
    assert row.data['delivery_status'] == 'cancelled' and row.data['claimed_at'] == iso(T)


async def test_legacy_confirmed_booking_reminders_and_restart_cleanup(client, db_session, managed):
    reg, event = await fixture_registration(client, db_session, managed)
    await db_session.delete(await db_session.get(JourneyState, 'event:' + event.public_id))
    await db_session.commit()
    scheduler = ReminderService(clock=lambda: T)
    await scheduler.process_due_reminders(db_session)
    start = iso(dt(event.start_time))
    seven = await db_session.get(JourneyState, f'outbox:reminder:{reg.id}:{start}:7d')
    one = await db_session.get(JourneyState, f'outbox:reminder:{reg.id}:{start}:1d')
    assert seven and one and seven.data['delivery_status'] == one.data['delivery_status'] == 'pending'
    await NotificationService(clock=lambda: T + timedelta(days=3)).process_notification(
        db_session, seven, SyntheticSender())
    assert seven.data['delivery_status'] == 'dry_run'
    reg.status = RegistrationStatusEnum.cancelled
    await db_session.commit()
    await scheduler.process_due_reminders(db_session)
    assert one.data['delivery_status'] == 'cancelled' and seven.data['delivery_status'] == 'dry_run'
    conversation = await client.get(CONVERSATION, params={'registration_id': reg.id}, headers=auth(managed[1]['a']))
    assert conversation.status_code == 200
    reminders = {m['template']: m['delivery_status'] for m in conversation.json()['messages']
                 if m['kind'] == 'scheduled_reminder'}
    assert reminders == {'event_reminder_7_days': 'dry_run', 'event_reminder_1_day': 'cancelled'}


async def test_decline_before_dispatch_has_complete_non_actionable_preview(client, managed, offered_booking):
    waiting, _, offer, _ = offered_booking
    people = managed[1]
    headers = auth(people['b'])
    declined = await client.post(f"/api/v2/waitlist/offers/{offer['id']}/decline", headers=headers,
                                 json=envelope({}, offer['version']))
    assert declined.status_code == 200
    response = await client.get(CONVERSATION, params={'registration_id': waiting}, headers=headers)
    message = next(m for m in response.json()['messages'] if m['kind'] == 'waitlist_offer')
    assert message['message_source'] == 'reconstructed_preview'
    assert message['event_title'] in message['message']
    assert message['delivery_status'] == 'cancelled' and not message['external_delivery']
    assert message['cta']['kind'] == 'view_booking'
    reply, = response.json()['replies']
    assert reply == {'action': 'decline', 'at': reply['at'], 'offer_id': offer['id'], 'registration_id': waiting}
    cancellation = next(m for m in response.json()['messages'] if m['template'] == 'registration_cancelled')
    assert dt(message['created_at']) <= dt(reply['at']) <= dt(cancellation['created_at'])
