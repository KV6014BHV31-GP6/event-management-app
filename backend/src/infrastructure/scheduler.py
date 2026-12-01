"""Run durable reminder, notification and waitlist jobs with stdlib asyncio."""
import asyncio
import logging
import os
from contextlib import asynccontextmanager
from sqlalchemy import select
from src.core.database import AsyncSessionLocal
from src.events.models import EventModel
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
    instant = policy.now()
    async with session_factory() as db:
        offers = (await db.execute(select(
            JourneyState.event_id, JourneyState.data, EventModel.end_time
        ).join(EventModel, EventModel.id == JourneyState.event_id).where(
            JourneyState.kind == 'offer', JourneyState.data['state'].as_string() == 'offered'
        ))).all()
        event_ids = {event_id for event_id, data, end_time in offers
                     if min(policy.dt(data['expires_at']), policy.dt(end_time)) <= instant}
    for event_id in sorted(event_ids):
        async with session_factory.begin() as db:
            event = await db.scalar(select(EventModel).where(EventModel.id == event_id)
                                    .with_for_update().execution_options(populate_existing=True))
            work = await policy.workflow(db, event) if event else None
            if work and work.data['state'] == 'published' and await allocation.reconcile(db, event):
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
