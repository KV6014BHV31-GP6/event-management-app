"""Austin notification processing/templates adapted to one durable Journey outbox.
Claims commit before I/O; cancellation rechecks under the event lock. Unknown never retries.
"""
from datetime import timedelta, timezone
from sqlalchemy import select
from src.notifications.repo import NotificationRepository, compatibility_view, delivery_status
from src.notifications.schemas import RegistrationContext
from src.notifications.whatsapp_sender import DeliveryResult
from src.journey.models import JourneyState
from src.journey.policy import dt, iso
from src.journey import policy
from src.journey import allocation
from src.notifications.links import booking_url
from src.events.models import EventModel, EventStatusEnum
from src.registrations.models import RegistrationModel
import logging
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
logger=logging.getLogger(__name__)

REMINDER_NOTIFICATION_TYPES = {'7d': 'event_reminder_7_days', '1d': 'event_reminder_1_day'}
LIFECYCLE_TYPES = {
    'application_received': 'registration_submitted', 'confirmation': 'registration_approved',
    'cancellation': 'registration_cancelled', 'waitlisted': 'registration_waitlisted',
    'waitlist_offer': 'waitlist_promoted', 'reminder': 'event_reminder',
    'waitlist_confirmed': 'waitlist_confirmed',
}
BOOKING_NOTICE_KINDS = {
    *LIFECYCLE_TYPES, 'scheduled_reminder', 'offer_expired', 'rejection', 'correction', 'event_changed',
}


def template_for(data):
    return (data.get('notification_type') or LIFECYCLE_TYPES.get(data.get('kind'))
            or REMINDER_NOTIFICATION_TYPES.get(data.get('reminder_type')))


def event_zone(context):
    try:
        return ZoneInfo(context.event_timezone)
    except (ZoneInfoNotFoundError, TypeError, ValueError):
        return timezone.utc


def message_details(context, tz):
    start = dt(context.event_start_time).astimezone(tz).strftime('%Y-%m-%d %H:%M %Z')
    details = [f'Venue: {context.event_location}'] if context.event_location else []
    url = booking_url(context)
    if url and context.booking_access == 'member':
        details.append(f'Sign in to your booking: {url}')
    elif url:
        details.extend([f'Booking reference: {context.registration_id}', f'Verify your booking: {url}'])
    return start, details

class NotificationService:
    def __init__(self, notification_repo=None, clock=None):
        self.repo=notification_repo or NotificationRepository()
        self.clock=clock or policy.now

    async def outbox_view(self, db, row, context=None):
        view = compatibility_view(row)
        if view.get('message_source') == 'adapter_argument':
            return {**view, 'payload_preview': view['message']}
        kind = view.get('kind')
        old_blank = kind == 'scheduled_reminder' and not (view.get('message') or '').strip()
        retired_offer = kind == 'waitlist_offer' and delivery_status(row) in {'cancelled', 'expired'}
        if delivery_status(row) != 'pending' and not (old_blank or retired_offer):
            return view
        registration_id = row.data.get('registration_id')
        if not registration_id or kind not in BOOKING_NOTICE_KINDS:
            return view
        if context is None:
            context = await self.repo.get_registration_context(db, registration_id)
        if not context or context.event_id != row.event_id:
            return view
        original_start = row.data.get('event_start_at') if kind == 'scheduled_reminder' else None
        if old_blank:
            original_start = original_start or row.data.get('expires_at')
        if original_start:
            context = context.model_copy(update={'event_start_time': dt(original_start)})
        preview = await self.render_payload(view, context)
        return {**view, 'message': preview if old_blank else view['message'],
                'payload_preview': preview, 'message_source': 'reconstructed_preview' if old_blank or retired_offer else 'queue_preview',
                'booking_url': booking_url(context), 'booking_access': context.booking_access}

    async def render_payload(self, data, context):
        notification_type = template_for(data)
        if notification_type:
            return await self.build_message(notification_type, context, data.get('expires_at'))
        if data.get('kind') in BOOKING_NOTICE_KINDS:
            start, details = message_details(context, event_zone(context))
            return '\n'.join([data['message'], f'Event: {context.event_title} on {start}', *details])
        return data['message']

    async def participant_conversation(self, db, user_id, registration_id=None):
        rows = await self.repo.participant_outbox(db, user_id, registration_id)
        contexts = {}
        messages = []
        for row in rows:
            data = row.data
            kind = data.get('kind')
            if kind not in BOOKING_NOTICE_KINDS:
                continue
            booking_id = data['registration_id']
            if booking_id not in contexts:
                contexts[booking_id] = await self.repo.get_registration_context(db, booking_id)
            context = contexts[booking_id]
            if not context or context.event_id != row.event_id:
                continue
            href = booking_url(context, same_origin=True)
            cta = {'kind': 'view_booking', 'href': href} if href else None
            if href and kind == 'waitlist_offer' and delivery_status(row) not in {'cancelled', 'expired'}:
                event = await db.get(EventModel, row.event_id)
                offer = await self.active_offer_notice(db, row, event, context.registration_status)
                if offer is not None:
                    cta = {
                        'kind': 'review_offer', 'href': href, 'offer_id': offer.data['id'],
                        'expires_at': offer.data['expires_at'], 'offer_version': offer.version,
                    }
            view = await self.outbox_view(db, row, context)
            status = delivery_status(row)
            event_start = data.get('event_start_at')
            if not event_start and kind in {'reminder', 'scheduled_reminder'}:
                event_start = data.get('expires_at')
            messages.append({
                'id': data['id'], 'kind': kind, 'template': template_for(data) or kind,
                'event_public_id': context.event_public_id, 'event_title': context.event_title,
                'event_location': context.event_location, 'event_timezone': str(event_zone(context)),
                'event_start_at': event_start or iso(dt(context.event_start_time)),
                'registration_id': booking_id, 'registration_status': context.registration_status,
                'created_at': data.get('created_at'), 'scheduled_at': data.get('due_at') or data.get('scheduled_at'),
                'delivery_status': status, 'external_delivery': status == 'delivered' and data.get('external_delivery') is True,
                'message': view.get('payload_preview') or view['message'],
                'message_source': view.get('message_source', 'stored_outbox'),
                'booking_url': href, 'cta': cta,
            })
        return messages

    async def participant_replies(self, db, user_id, registration_id=None):
        decisions = await self.repo.participant_offer_decisions(db, user_id, registration_id)
        replies = []
        for decision in decisions:
            # Settlement predates the booking notice produced by the same operation.
            at = decision['settled_at'] or decision['recorded_at']
            if not at:
                continue
            try:
                timestamp = dt(at)
            except (TypeError, ValueError):
                continue
            replies.append((timestamp, {
                'action': decision['kind'].removeprefix('offer_'),
                'at': iso(timestamp),
                'offer_id': decision['offer_id'],
                'registration_id': decision['registration_id'],
            }))
        replies.sort(key=lambda entry: (entry[0], entry[1]['offer_id']))
        return [reply for _, reply in replies]

    async def active_offer_notice(self, db, row, event, registration_status):
        if (not event or event.status != EventStatusEnum.active or registration_status != 'waiting'
                or row.data.get('cancel_requested') or not row.key.startswith('outbox:offer:')):
            return None
        work = await db.get(JourneyState, 'event:' + event.public_id, populate_existing=True)
        if ((work and work.data.get('state') != 'published')
                or allocation.booking_cutoff(event, work) <= self.clock()):
            return None
        offer = await db.get(JourneyState, row.key.removeprefix('outbox:'), populate_existing=True)
        deadline = row.data.get('expires_at')
        if (not offer or offer.kind != 'offer' or offer.event_id != row.event_id or not deadline
                or offer.data.get('id') != offer.key.removeprefix('offer:')
                or offer.data.get('registration_id') != row.data.get('registration_id')
                or offer.data.get('state') != 'offered' or not offer.data.get('expires_at')
                or dt(offer.data['expires_at']) != dt(deadline) or dt(deadline) <= self.clock()):
            return None
        return offer

    async def recover_stale_claims(self,db):
        rows=list((await db.scalars(select(JourneyState).where(JourneyState.kind=='outbox').order_by(JourneyState.event_id,JourneyState.key))).all())
        for row in rows:
            if delivery_status(row)=='processing' and dt(row.data['claimed_at'])<self.clock()-timedelta(minutes=10):
                await db.scalar(select(EventModel).where(EventModel.id==row.event_id).with_for_update())
                await db.refresh(row)
                if delivery_status(row)=='processing' and dt(row.data['claimed_at'])<self.clock()-timedelta(minutes=10):
                    await self.repo.mark(db,row,'unknown',error_code='INTERRUPTED_SEND_RECONCILE_FIRST')
        await db.commit()

    async def process_pending_notifications(self,db,whatsapp_sender):
        await self.recover_stale_claims(db)
        rows=await self.repo.get_pending_notifications(db,limit=10000)
        due=sorted((r for r in rows if dt(r.data.get('due_at') or r.data['scheduled_at'])<=self.clock()),key=lambda r:(r.data['scheduled_at'],r.key))[:100]
        for notification in due:
            await self.process_notification(db,notification,whatsapp_sender)

    async def _eligible(self,db,row):
        event=await db.scalar(select(EventModel).where(EventModel.id==row.event_id).with_for_update().execution_options(populate_existing=True))
        await db.refresh(row)
        # A stale pending snapshot may now be an unresolved/completed provider
        # attempt. Recheck after the lock/refresh before eligibility mutates it.
        if delivery_status(row) not in {'pending','processing'}: return False
        if not event: return False
        if row.data.get('cancel_requested'):
            await self.repo.mark(db,row,'cancelled');return False
        expiry=dt(row.data['expires_at']) if row.data.get('expires_at') else None
        if expiry and (expiry<self.clock() or expiry==self.clock() and row.data['kind']!='reminder'):
            await self.repo.mark(db,row,'expired');return False
        if row.data.get('reminder_type') or row.data['kind']=='reminder':
            reg=await db.get(RegistrationModel,row.data['registration_id'],populate_existing=True)
            work=await db.get(JourneyState,'event:'+event.public_id,populate_existing=True)
            if (not reg or reg.event_id != event.id or reg.status.value != 'approved'
                    or event.status != EventStatusEnum.active or (work and work.data['state'] != 'published')
                    or (row.data.get('event_start_at') or row.data.get('expires_at')) != iso(dt(event.start_time))):
                await self.repo.mark(db,row,'cancelled');return False
            if row.data['kind'] == 'scheduled_reminder' and dt(row.data['scheduled_at']) > self.clock():
                return False
        elif row.data['kind'] in {'confirmation','waitlist_confirmed','waitlist_offer','waitlisted'}:
            reg=await db.get(RegistrationModel,row.data['registration_id'],populate_existing=True)
            if not reg or reg.event_id != event.id or reg.status.value != ('approved' if row.data['kind'] in {'confirmation','waitlist_confirmed'} else 'waiting'):
                await self.repo.mark(db,row,'cancelled');return False
            if row.data['kind'] == 'waitlist_offer':
                offer = await self.active_offer_notice(db, row, event, reg.status.value)
                work = await policy.workflow(db, event)
                if (not offer or offer.data.get('pool') != allocation.pool(reg)
                        or not await allocation.eligible_waiter(db, event, work, reg)):
                    await self.repo.mark(db, row, 'cancelled', cancel_requested=True,
                                         cancellation_reason='OFFER_NO_LONGER_ACTIVE')
                    return False
        return True

    async def process_notification(self,db,notification,whatsapp_sender):
        if delivery_status(notification) not in {'pending','processing'}:
            return
        if not await self._eligible(db,notification):
            await db.commit();return
        if not await self.repo.claim(db,notification,self.clock()):
            await db.commit();return
        await db.commit()  # durable claim BEFORE any provider call
        if not await self._eligible(db,notification) or delivery_status(notification)!='processing':
            await db.commit();return
        # Keep the event lock through send/result persistence, serializing cancellation.
        context=await self.repo.get_registration_context(db,notification.data['registration_id']) if notification.data['registration_id'] else None
        if not context or context.event_id != notification.event_id:
            await self.repo.mark(db,notification,'dry_run',error_code='INTERNAL_ONLY_NO_RECIPIENT');await db.commit();return
        message = await self.render_payload(notification.data, context)
        try:
            result=await whatsapp_sender.send(phone_number=context.participant_phone,message=message)
        except Exception:
            result=DeliveryResult('unknown',code='PROVIDER_RESULT_UNKNOWN')
        snapshot = {'message': message, 'message_source': 'adapter_argument'}
        if notification.data.get('kind') in BOOKING_NOTICE_KINDS:
            snapshot.update(booking_url=booking_url(context), booking_access=context.booking_access)
        await self.repo.mark(db,notification,result.status,provider_id=result.provider_id,
            provider='TWILIO' if result.status in {'accepted','delivered','unknown'} else 'DEMO_OUTBOX',
            external_delivery=result.status=='delivered', error_code=result.code, processed_at=iso(self.clock()),
            **snapshot)
        await db.commit()

    async def record_provider_receipt(self,db,key,provider_id,status):
        if status not in {'accepted','delivered','failed','unknown'}: raise ValueError('Invalid provider status')
        row=await db.get(JourneyState,key)
        if not row or delivery_status(row) not in {'accepted','unknown','delivered','failed'}: raise ValueError('No provider attempt to reconcile')
        await db.scalar(select(EventModel).where(EventModel.id==row.event_id).with_for_update())
        await db.refresh(row)
        existing=row.data.get('provider_id')
        if existing and existing!=provider_id: raise ValueError('Provider reference mismatch')
        if delivery_status(row)=='delivered' and status!='delivered': return
        await self.repo.mark(db,row,status,provider_id=provider_id,external_delivery=status=='delivered')
        await db.commit()
    async def build_message(
        self,
        notification_type: str,
        context: RegistrationContext,
        expires_at=None,
    ) -> str:
        """
        Compiles and renders a highly tailored WhatsApp string payload based on the targeted
        notification type using the pre-fetched flattened registration context data.
        """
        attendee_name = context.participant_name or "Valued Guest"
        event_title = context.event_title or "our upcoming event"

        tz = event_zone(context)
        event_date, details = message_details(context, tz)
        when = f" on {event_date}"

        # Comprehensive type matrix rendering rules driven by contextual parameters
        if notification_type == "registration_submitted":
            body = f"Hello {attendee_name}, your application for '{event_title}'{when} was received. Check your booking for the review outcome."

        elif notification_type == "registration_approved":
            body = f"Great news {attendee_name}! Your registration for '{event_title}'{when} has been APPROVED. See you there!"

        elif notification_type == "registration_waitlisted":
            body = f"Hello {attendee_name}, you have been added to the waitlist for '{event_title}'{when}."

        elif notification_type == "waitlist_confirmed":
            body = f"Hi {attendee_name}, a place has become available at '{event_title}'{when}. Your booking is now confirmed. View your booking for the details."

        elif notification_type == "registration_cancelled":
            body = f"Hello {attendee_name}, your registration for '{event_title}'{when} has been cancelled."

        elif notification_type == "waitlist_promoted":
            deadline = dt(expires_at).astimezone(tz).isoformat(timespec='seconds') if expires_at else None
            cutoff = f"before {deadline} ({tz})" if deadline else "before the offer expires"
            body = f"Hi {attendee_name}, a place is on hold for you at '{event_title}'{when}. Accept {cutoff} to confirm your booking."

        elif notification_type == "event_reminder":
            body = f"Hi {attendee_name}, this is your reminder for '{event_title}'{when}. See you there!"

        elif notification_type == "event_reminder_7_days":
            body = f"Hi {attendee_name}, this is your 7-day reminder for '{event_title}'{when}. Get ready!"

        elif notification_type == "event_reminder_1_day":
            body = f"Hi {attendee_name}, this is your 1-day reminder for '{event_title}'{when}. See you there!"

        else:
            logger.warning(
                f"Unrecognized notification type mapping requested: {notification_type}")
            body = f"Hello {attendee_name}, this is a status update regarding your registration for '{event_title}'."
        return "\n".join([body, *details])
