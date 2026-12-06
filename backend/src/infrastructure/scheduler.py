"""Run durable reminder, notification and waitlist jobs with stdlib asyncio."""
import asyncio
import logging
import os
from contextlib import asynccontextmanager
from sqlalchemy import select
from src.core.database import AsyncSessionLocal
from src.events.models import EventModel, EventStatusEnum
from src.registrations.models import RegistrationModel, RegistrationStatusEnum
from src.journey import allocation, policy
from src.journey.models import JourneyState
from src.notifications.service import NotificationService
from src.notifications.whatsapp_sender import configured_sender
from src.reminders.service import ReminderService

logger=logging.getLogger(__name__)

async def process_due_reminders_job(session_factory=AsyncSessionLocal):
    async with session_factory() as db:
        await ReminderService().process_due_reminders(db)

async def process_pending_notifications_job(session_factory=AsyncSessionLocal):
    async with session_factory() as db:
        await NotificationService().process_pending_notifications(db,configured_sender())


async def reconcile_waitlist_job(session_factory=AsyncSessionLocal):
    # Eligibility, assignments and deadlines can change while a hold is live.
    # Recheck each affected event under its own lock, including legacy events.
    async with session_factory() as db:
        holds = select(JourneyState.event_id).where(
            JourneyState.kind == 'offer', JourneyState.data['state'].as_string() == 'offered'
        )
        # Disabling a leader can free reserved quota without any existing hold.
        # Acquire the event lock here, outside the account access transaction.
        queues = select(RegistrationModel.event_id).join(
            EventModel, EventModel.id == RegistrationModel.event_id
        ).where(RegistrationModel.status == RegistrationStatusEnum.waiting,
                EventModel.status == EventStatusEnum.active, EventModel.end_time > policy.now())
        event_ids = (await db.scalars(holds.union(queues))).all()
    for event_id in sorted(event_ids):
        async with session_factory.begin() as db:
            event = await db.scalar(select(EventModel).where(EventModel.id == event_id)
                                    .with_for_update().execution_options(populate_existing=True))
            work = await policy.workflow(db, event) if event else None
            if event and (not work or work.data['state'] == 'published') and await allocation.reconcile(db, event):
                await policy.bump(db, event)


async def run_scheduler():
    interval=max(1,int(os.getenv('NU_NOTIFICATION_INTERVAL_SECONDS','60')))
    while True:
        for job in (reconcile_waitlist_job, process_due_reminders_job, process_pending_notifications_job):
            try:
                await job()
            except asyncio.CancelledError:
                raise
            except Exception:
                # Provider/DB exception details may contain private values.
                logger.error('Scheduler job %s failed; durable tasks retained', job.__name__)
        await asyncio.sleep(interval)

@asynccontextmanager
async def lifespan(app):
    enabled=os.getenv('NU_NOTIFICATION_SCHEDULER','on' if os.getenv('NU_DEMO_PROFILE')=='synthetic' else 'off')=='on'
    task=asyncio.create_task(run_scheduler()) if enabled else None
    try:
        yield
    finally:
        if task:
            task.cancel()
            try: await task
            except asyncio.CancelledError: pass
