from datetime import UTC, datetime
from typing import ClassVar

from sqlalchemy import CheckConstraint
from sqlmodel import Field, SQLModel


class AttachmentBase(SQLModel):
    filename: str
    content_type: str


class Attachment(AttachmentBase, table=True):
    id: int | None = Field(default=None, primary_key=True)
    # Exactly one owner is set (enforced by ck_attachment_one_owner).
    service_entry_id: int | None = Field(
        default=None, foreign_key="serviceentry.id", index=True, ondelete="CASCADE"
    )
    reminder_id: int | None = Field(
        default=None, foreign_key="reminder.id", index=True, ondelete="CASCADE"
    )
    reminder_completion_id: int | None = Field(
        default=None, foreign_key="remindercompletion.id", index=True, ondelete="CASCADE"
    )
    path: str
    uploaded_at: datetime = Field(default_factory=lambda: datetime.now(UTC))

    __table_args__: ClassVar[tuple[CheckConstraint, ...]] = (
        CheckConstraint(
            "(service_entry_id IS NOT NULL) + (reminder_id IS NOT NULL)"
            + " + (reminder_completion_id IS NOT NULL) = 1",
            name="ck_attachment_one_owner",
        ),
    )


class AttachmentRead(AttachmentBase):
    id: int
