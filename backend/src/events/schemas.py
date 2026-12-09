from datetime import datetime, timezone
from enum import Enum
from pydantic import BaseModel, Field, model_validator, field_validator
from typing import Literal, Optional
from src.files.schemas import FileReference


class EventStatus(str, Enum):
    ACTIVE = "active"
    CANCELLED = "cancelled"
    COMPLETED = "completed"


class EventCreate(BaseModel):
    title: str = Field(..., max_length=255)
    overview: Optional[str] = None
    location: str = Field(..., max_length=255)
    online_quota: int = Field(..., ge=0)
    offline_quota: int = Field(..., ge=0)
    start_time: datetime
    end_time: datetime
    image_path: Optional[str] = Field(default=None, max_length=512)
    image_file_ids: list[str] = Field(default_factory=list, max_length=3)

    @field_validator("start_time", "end_time")
    @classmethod
    def normalize_time(cls, value: datetime) -> datetime:
        return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value

    @model_validator(mode="after")
    def validate_timestamps(self) -> "EventCreate":
        if self.end_time <= self.start_time:
            raise ValueError("end_time must be later than start_time.")
        return self


class EventUpdate(BaseModel):
    title: Optional[str] = Field(None, max_length=255)
    overview: Optional[str] = None
    location: Optional[str] = Field(None, max_length=255)
    online_quota: Optional[int] = Field(None, ge=0)
    offline_quota: Optional[int] = Field(None, ge=0)
    start_time: Optional[datetime] = None
    end_time: Optional[datetime] = None
    status: Optional[EventStatus] = None
    image_path: Optional[str] = Field(None, max_length=512)
    image_file_ids: Optional[list[str]] = Field(None, max_length=3)

    @field_validator('image_file_ids')
    @classmethod
    def reject_null_image_ids(cls,value):
        if value is None:raise ValueError('Omit image_file_ids to retain images; use [] to clear.')
        return value

    @field_validator("title", "location", "online_quota", "offline_quota", "start_time", "end_time", "status")
    @classmethod
    def reject_explicit_null(cls, value):
        if value is None:
            raise ValueError("This field cannot be null; omit it to retain the current value.")
        if isinstance(value, datetime) and value.tzinfo is None:
            return value.replace(tzinfo=timezone.utc)
        return value

    @model_validator(mode="after")
    def validate_update_timestamps(self) -> "EventUpdate":
        if self.start_time and self.end_time:
            if self.end_time <= self.start_time:
                raise ValueError("end_time must be later than start_time.")
        return self


class EventResponse(EventCreate):
    id: int
    public_id: str = Field(..., max_length=21,
                           description="Unique 21-character NanoID structural string")
    organizer_id: str
    status: EventStatus
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True


class QuotaDetailItem(BaseModel):
    approved: int
    capacity: int
    offer_holds: int = Field(default=0, ge=0)
    available: int = Field(default=0, ge=0)


class EventQuotaAggregate(BaseModel):
    online: QuotaDetailItem
    offline: QuotaDetailItem
    total: QuotaDetailItem
    waiting_count: int = Field(..., alias="waitingCount")

    model_config = {"populate_by_name": True}


class EventResponse(BaseModel):
    id: int
    public_id: str = Field(..., max_length=21,
                           description="Unique 21-character NanoID structural string")
    organizer_id: str
    title: str
    overview: Optional[str] = None
    location: str
    online_quota: int
    offline_quota: int
    start_time: datetime
    end_time: datetime
    status: EventStatus
    created_at: datetime
    updated_at: datetime
    image_path: Optional[str] = None
    quota: EventQuotaAggregate  # Real-time computed quota summary block
    image_files: list[FileReference] = Field(default_factory=list)
    workflow: dict | None = None
    registration_state: Literal['upcoming', 'open', 'closed', 'ended'] | None = None

    class Config:
        from_attributes = True


class PaginatedEventResponse(BaseModel):
    total_count: int
    page: int
    page_size: int
    total_pages: int
    data: list[EventResponse]

    class Config:
        from_attributes = True
