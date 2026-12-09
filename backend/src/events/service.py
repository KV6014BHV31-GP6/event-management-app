from nanoid import generate
from fastapi import HTTPException
from sqlalchemy import func, or_, case
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select
from src.events.models import EventModel, EventStatusEnum
from src.events.schemas import EventCreate, EventUpdate
from src.registrations.models import RegistrationModel, RegistrationStatusEnum, RegistrationChannelEnum
from src.phase2 import assets


def registration_state(event, work=None):
    from src.journey.policy import dt, now

    instant = now()
    if event['status'] == 'cancelled':
        return 'closed'
    if event['status'] == 'completed' or dt(event['end_time']) <= instant:
        return 'ended'
    if work:
        if work.data['state'] != 'published':
            return 'closed'
        checkin_end = work.data.get('policy', {}).get('checkin_closes_at')
        if checkin_end and instant > dt(checkin_end):
            return 'closed'
        if instant < dt(work.data['registration_opens_at']):
            return 'upcoming'
        if instant > dt(work.data['registration_closes_at']):
            return 'closed'
    return 'open'


class EventService:
    def __init__(self, db: AsyncSession):
        self.db = db

    def _build_aggregate_quota_subquery(self):
        """
        Generates an optimized aggregate select configuration block matching the custom status metrics.
        Executes a single grouped count over the target registrations matrix.
        """
        return [
            func.coalesce(
                func.count().filter(
                    RegistrationModel.status == RegistrationStatusEnum.approved,
                    RegistrationModel.channel == RegistrationChannelEnum.online
                ), 0
            ).label("approved_online_count"),
            func.coalesce(
                func.count().filter(
                    RegistrationModel.status == RegistrationStatusEnum.approved,
                    RegistrationModel.channel.in_([
                        RegistrationChannelEnum.offline,
                        RegistrationChannelEnum.walkin
                    ])
                ), 0
            ).label("approved_offline_count"),
            func.coalesce(
                func.count().filter(
                    RegistrationModel.status == RegistrationStatusEnum.waiting
                ), 0
            ).label("waiting_count")
        ]

    def _format_event_quota_dict(self, event: EventModel, online_app: int, offline_app: int, waiting: int) -> dict:
        """
        Formats raw database scalars cleanly into the structured event dictionary payload.
        """
        total_approved = online_app + offline_app
        total_capacity = event.online_quota + event.offline_quota

        # Invert database row tracking parameters into schema objects dynamically
        event_dict = {c.name: getattr(event, c.name)
                      for c in event.__table__.columns}
        event_dict["status"] = event.status.value
        event_dict["quota"] = {
            "online": {"approved": online_app, "capacity": event.online_quota,
                       "offer_holds": 0, "available": max(0, event.online_quota - online_app)},
            "offline": {"approved": offline_app, "capacity": event.offline_quota,
                        "offer_holds": 0, "available": max(0, event.offline_quota - offline_app)},
            "total": {"approved": total_approved, "capacity": total_capacity,
                      "offer_holds": 0, "available": max(0, event.online_quota - online_app) + max(0, event.offline_quota - offline_app)},
            "waitingCount": waiting
        }
        return event_dict

    async def _add_offer_holds(self, events):
        """Expose active invitation holds without publishing private offer data."""
        if not events:
            return
        from src.journey.models import JourneyState
        from src.journey.allocation import active_offer
        from src.journey.policy import now

        by_id = {event['id']: event for event in events}
        held = {event_id: {'online': 0, 'offline': 0} for event_id in by_id}
        offers = (await self.db.scalars(select(JourneyState).where(
            JourneyState.kind == 'offer', JourneyState.event_id.in_(by_id),
            JourneyState.data['state'].as_string() == 'offered'))).all()
        instant = now()
        for offer in offers:
            pool = offer.data.get('pool')
            if pool in ('online', 'offline') and active_offer(offer, instant):
                held[offer.event_id][pool] += 1
        for event_id, event in by_id.items():
            quota = event['quota']
            for pool in ('online', 'offline'):
                entry = quota[pool]
                entry['offer_holds'] = held[event_id][pool]
                entry['available'] = max(0, entry['capacity'] - entry['approved'] - entry['offer_holds'])
            quota['total']['offer_holds'] = sum(held[event_id].values())
            quota['total']['available'] = quota['online']['available'] + quota['offline']['available']

    async def create_event(self, event_in: EventCreate, organizer_id: str) -> dict:
        """
        Creates an event record and seeds an initialized, empty quota metrics footprint.
        """
        from src.journey import policy
        # A credential reset/deactivation may complete while this request waits.
        # Recheck the presented generation under the creator lock before any write.
        actor = await policy.fresh(self.db, organizer_id)
        if actor.role.value != 'organizer':
            raise HTTPException(status_code=403, detail='Organizer access required.')
        generated_public_id = generate(size=21)
        event_data = event_in.model_dump()
        image_ids=event_data.pop('image_file_ids',[])
        await assets.validate(self.db,image_ids,organizer_id,'event_image')

        db_event = EventModel(
            **event_data,
            public_id=generated_public_id,
            organizer_id=organizer_id,
            status=EventStatusEnum.active
        )

        self.db.add(db_event)
        await self.db.flush()
        await assets.attach_images(self.db,db_event.id,image_ids,organizer_id)
        await self.db.commit()
        await self.db.refresh(db_event)

        result=self._format_event_quota_dict(db_event, 0, 0, 0)
        result['image_files']=await assets.images(self.db,db_event.id)
        result['registration_state']=registration_state(result)
        return result

    async def get_event_by_public_id(self, public_id: str, include_drafts: bool = False) -> dict | None:
        """
        Fetches event profiles combined with aggregated registration summaries in one execution.
        """
        stmt = (
            select(EventModel, *self._build_aggregate_quota_subquery())
            .outerjoin(RegistrationModel, EventModel.id == RegistrationModel.event_id)
            .where(EventModel.public_id == public_id)
            .group_by(EventModel.id)
        )

        res = await self.db.execute(stmt)
        row = res.first()
        if not row:
            return None

        event, online_app, offline_app, waiting = row
        from src.journey.policy import workflow
        work=await workflow(self.db,event)
        if work and work.data["state"]=="draft" and not include_drafts:return None
        result=self._format_event_quota_dict(event, online_app, offline_app, waiting)
        await self._add_offer_holds([result])
        result['image_files']=await assets.images(self.db,event.id)
        result['workflow']={k:work.data.get(k) for k in ('state','timezone','registration_opens_at','registration_closes_at','change_notice')} if work else None
        result['registration_state']=registration_state(result, work)
        return result

    async def update_event(self, public_id: str, event_update: EventUpdate) -> dict | None:
        """
        Locates the targeted profile, commits patches, and recalculates its current quotas.
        """
        stmt = select(EventModel).where(EventModel.public_id == public_id)
        res = await self.db.execute(stmt)
        db_event = res.scalar_one_or_none()

        if not db_event:
            return None

        update_data = event_update.model_dump(exclude_unset=True)
        image_ids=update_data.pop('image_file_ids',None)
        from src.journey.policy import require_capacity, dt, now
        from src.journey import allocation
        await require_capacity(self.db, db_event, update_data)
        was_closed = db_event.status != EventStatusEnum.active or dt(db_event.end_time) <= now()
        if 'start_time' in update_data and dt(update_data['start_time']) != dt(db_event.start_time):
            await allocation.invalidate_consents(self.db, db_event)
        if image_ids is not None:await assets.attach_images(self.db,db_event.id,image_ids,db_event.organizer_id)
        for key, value in update_data.items():
            if key == "status" and value is not None:
                setattr(db_event, key, EventStatusEnum[value.lower()])
            else:
                setattr(db_event, key, value)

        if was_closed or db_event.status != EventStatusEnum.active or dt(db_event.end_time) <= now():
            for offer in await allocation.offers(self.db, db_event):
                if offer.data['state'] == 'offered':
                    await allocation.settle_offer(self.db, offer, 'invalidated')
        if db_event.status == EventStatusEnum.active and dt(db_event.end_time) > now():
            await allocation.reconcile(self.db, db_event)
        self.db.add(db_event)
        await self.db.commit()

        # Re-fetch with fresh aggregated numbers to return the modified details cleanly
        return await self.get_event_by_public_id(public_id)

    async def get_paginated_events(
        self,
        page: int = 1,
        page_size: int = 20,
        status_filter: str | None = None,
        keyword: str | None = None,
        organizer_id: str | None = None
    ) -> dict:
        """
        Returns a paginated bundle of all matching system event rows, pulling
        all structural quota indicators within a single database flight block.
        """
        # Build core filtering parameters
        from src.journey.models import JourneyState
        # Draft sidecars are excluded from public and legacy list routes.
        where_conds = [] if organizer_id else [~EventModel.id.in_(select(JourneyState.event_id).where(JourneyState.kind=="event",JourneyState.data["state"].as_string()=="draft"))]
        if organizer_id:where_conds.append(EventModel.organizer_id==organizer_id)
        if status_filter:
            if status_filter.lower() not in EventStatusEnum.__members__:
                raise HTTPException(status_code=422, detail="Unknown event status.")
            where_conds.append(EventModel.status ==
                               EventStatusEnum[status_filter.lower()])
        if keyword:
            where_conds.append(
                or_(
                    EventModel.title.ilike(f"%{keyword}%"),
                    EventModel.overview.ilike(f"%{keyword}%")
                )
            )

        # 1. Total records count pass
        count_stmt = select(func.count()).select_from(EventModel)
        for cond in where_conds:
            count_stmt = count_stmt.where(cond)
        count_res = await self.db.execute(count_stmt)
        total_count = count_res.scalar_one()

        # 2. Main data extraction pass utilizing unified JOIN grouping mechanics
        data_stmt = (
            select(EventModel, *self._build_aggregate_quota_subquery())
            .outerjoin(RegistrationModel, EventModel.id == RegistrationModel.event_id)
        )
        for cond in where_conds:
            data_stmt = data_stmt.where(cond)

        offset = (page - 1) * page_size
        data_stmt = (
            data_stmt.group_by(EventModel.id)
            .order_by(EventModel.created_at.desc())
            .offset(offset)
            .limit(page_size)
        )

        data_res = await self.db.execute(data_stmt)
        rows = data_res.all()

        formatted_events = [
            self._format_event_quota_dict(event, online, offline, waiting)
            for event, online, offline, waiting in rows
        ]
        await self._add_offer_holds(formatted_events)
        from src.journey.policy import state
        for event in formatted_events:
            event['image_files']=await assets.images(self.db,event['id'])
            work=await state(self.db,'event:'+event['public_id'])
            event['workflow']={k:work.data.get(k) for k in ('state','timezone','registration_opens_at','registration_closes_at','change_notice')} if work else None
            event['registration_state']=registration_state(event, work)

        total_pages = (total_count + page_size -
                       1) // page_size if total_count > 0 else 0

        return {
            "total_count": total_count,
            "page": page,
            "page_size": page_size,
            "total_pages": total_pages,
            "data": formatted_events
        }
