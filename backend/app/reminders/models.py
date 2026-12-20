from datetime import UTC, datetime
from datetime import date as date_type
from typing import Literal

from sqlmodel import Field, SQLModel

from app.attachments.models import AttachmentRead
from app.maintenance.models import ServiceType

ReminderStatus = Literal["ok", "due_soon", "overdue"]


class ReminderBase(SQLModel):
    title: str
    notes: str | None = None

    due_date: date_type | None = None
    due_mileage_km: float | None = None

    # If set, completing this reminder schedules the next occurrence
    # instead of just marking it done.
    recurrence_days: int | None = None
    recurrence_km: float | None = None


class Reminder(ReminderBase, table=True):
    id: int | None = Field(default=None, primary_key=True)
    completed_at: datetime | None = Field(default=None, index=True)
    created_at: datetime = Field(default_factory=lambda: datetime.now(UTC))


class ReminderCreate(ReminderBase):
    # Bounds live here rather than on the base so an already-stored
    # out-of-range row still serialises through ReminderRead.
    title: str = Field(min_length=1, max_length=200)
    notes: str | None = Field(default=None, max_length=1000)
    due_mileage_km: float | None = Field(default=None, ge=0)
    recurrence_days: int | None = Field(default=None, gt=0)
    recurrence_km: float | None = Field(default=None, gt=0)


class ReminderRead(ReminderBase):
    id: int
    completed_at: datetime | None
    status: ReminderStatus


class ReminderCompletion(SQLModel, table=True):
    """One "Hotovo" on a reminder; the history shown on its detail page."""

    id: int | None = Field(default=None, primary_key=True)
    reminder_id: int = Field(foreign_key="reminder.id", index=True, ondelete="CASCADE")
    # `date_type` because the field name shadows the `date` annotation.
    date: date_type
    # Informational only: never validated, never fed into the car's current mileage.
    mileage_km: float | None = None
    note: str | None = None
    service_entry_id: int | None = Field(
        default=None, foreign_key="serviceentry.id", index=True, ondelete="SET NULL"
    )
    created_at: datetime = Field(default_factory=lambda: datetime.now(UTC))


class ReminderCompletionCreate(SQLModel):
    date: date_type | None = None  # None means today
    mileage_km: float | None = Field(default=None, ge=0)
    note: str | None = Field(default=None, max_length=1000)
    service_entry_id: int | None = None


class ReminderCompletionUpdate(SQLModel):
    date: date_type
    mileage_km: float | None = Field(default=None, ge=0)
    note: str | None = Field(default=None, max_length=1000)


class ReminderCompletionLink(SQLModel):
    service_entry_id: int | None


class LinkedServiceEntry(SQLModel):
    id: int
    date: date_type | None
    type: ServiceType
    description: str | None
    cost_czk: float | None
    is_draft: bool


class ReminderCompletionRead(SQLModel):
    id: int
    reminder_id: int
    date: date_type
    mileage_km: float | None
    note: str | None
    service_entry_id: int | None
    service_entry: LinkedServiceEntry | None
    attachments: list[AttachmentRead]


class ReminderDetail(ReminderRead):
    created_at: datetime
    attachments: list[AttachmentRead]
    completions: list[ReminderCompletionRead]


class ReminderCompleteResult(SQLModel):
    reminder: ReminderRead
    completion: ReminderCompletionRead
