"""Austin milestone generation, with explicit current-model join and UTC clock.
Reminder tasks share notification state: completion never implies external delivery.
"""
from datetime import timedelta
from sqlalchemy import or_, select
from fastapi import HTTPException
from src.events.models import EventModel, EventStatusEnum
from src.registrations.models import RegistrationModel, RegistrationStatusEnum as Status
from src.reminders.repo import ReminderRepository
from src.notifications.repo import NotificationRepository, delivery_status
from src.notifications.service import NotificationService, REMINDER_NOTIFICATION_TYPES
from src.journey.models import JourneyState
from src.journey.policy import dt, iso
from src.journey import policy

class ReminderService:
    def __init__(self, reminder_repo=None, notification_service=None, clock=None):
        self.reminder_repo = reminder_repo or ReminderRepository()
        self.notification_service = notification_service or NotificationService()
        self.clock = clock or policy.now

    async def create_reminders_for_approved_registration(self, db, registration_id):
        # No relationship is required or added to the existing Registration model.
        await db.flush()
        pair = (await db.execute(select(RegistrationModel,EventModel).join(
            EventModel,RegistrationModel.event_id==EventModel.id
        ).where(RegistrationModel.id==registration_id))).first()
        if not pair: raise HTTPException(404,'Registration not found')
        reg,event = pair
        event=await db.scalar(select(EventModel).where(EventModel.id==event.id).with_for_update().execution_options(populate_existing=True))
        reg=await db.get(RegistrationModel,reg.id,populate_existing=True)
        work = await db.get(JourneyState,'event:'+event.public_id)
        instant = dt(event.start_time)
        current = self.clock()
        start = iso(instant)
        confirmed = (reg.status == Status.approved and event.status == EventStatusEnum.active
                     and (not work or work.data['state'] == 'published'))
        await self.reminder_repo.cancel_by_registration(db, reg.id, except_start=start if confirmed else None)
        if not confirmed:
            return []
        ids=[]
        context = None
        for days,kind in ((7,'7d'),(1,'1d')):
            scheduled = instant-timedelta(days=days)
            # Do not create stale milestones retroactively after approval/reschedule.
            if scheduled < current: continue
            if context is None:
                context = await NotificationRepository.get_registration_context(db, reg.id)
            notification_type = REMINDER_NOTIFICATION_TYPES[kind]
            message = await self.notification_service.build_message(notification_type, context) if context else ''
            row=await NotificationRepository.create(db,event=event,reg=reg,kind='scheduled_reminder',
                key='reminder:'+reg.id+':'+start+':'+kind,
                message=message, scheduled_at=scheduled, reminder_type=kind,
                notification_type=notification_type,
                event_start_at=start, expires_at=start)
            if (delivery_status(row)=='cancelled' and not row.data.get('external_delivery')
                    and all(row.data.get(key) is None for key in ('claimed_at','processed_at','provider_id'))):
                await NotificationRepository.mark(db,row,'pending',cancel_requested=False)
            ids.append(row.data['id'])
        return ids

    async def process_due_reminders(self, db):
        # Find future confirmations, and revisit events with in-flight reminders after a restart.
        confirmed = select(RegistrationModel.id).where(
            RegistrationModel.event_id == EventModel.id, RegistrationModel.status == Status.approved,
        ).exists()
        queued = select(JourneyState.key).where(
            JourneyState.event_id == EventModel.id, JourneyState.kind == 'outbox',
            JourneyState.data['delivery_status'].as_string().in_({'pending', 'processing'}),
            or_(JourneyState.data['reminder_type'].as_string().is_not(None),
                JourneyState.data['kind'].as_string() == 'reminder'),
        ).exists()
        events = list((await db.scalars(select(EventModel).where(
            or_((EventModel.status == EventStatusEnum.active) & (EventModel.start_time > self.clock()) & confirmed,
                queued),
        ).order_by(EventModel.id))).all())
        for event in events:
            event=await db.scalar(select(EventModel).where(EventModel.id==event.id).with_for_update().execution_options(populate_existing=True))
            regs=await db.scalars(select(RegistrationModel).where(RegistrationModel.event_id==event.id))
            for reg in list(regs):
                await self.create_reminders_for_approved_registration(db,reg.id)
            await db.commit()

    async def cancel_registration_reminders(self, db, registration_id):
        await self.reminder_repo.cancel_by_registration(db,registration_id)
