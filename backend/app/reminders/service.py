from collections import defaultdict
from datetime import UTC, date, datetime, timedelta

from sqlmodel import Session, col, select

from app.attachments import storage
from app.attachments.models import Attachment, AttachmentRead
from app.car.service import get_or_create_profile
from app.core.duplicates import DuplicateEntryError, normalize_text
from app.core.errors import UserInputError
from app.core.required import required
from app.maintenance.models import ServiceEntry
from app.reminders.models import (
    LinkedServiceEntry,
    Reminder,
    ReminderCompleteResult,
    ReminderCompletion,
    ReminderCompletionCreate,
    ReminderCompletionRead,
    ReminderCompletionUpdate,
    ReminderCreate,
    ReminderDetail,
    ReminderRead,
    ReminderStatus,
)

DUE_SOON_DAYS = 14
DUE_SOON_KM = 500


def compute_status(reminder: Reminder, current_mileage_km: float, today: date) -> ReminderStatus:
    overdue = False
    due_soon = False

    if reminder.due_date is not None:
        if reminder.due_date < today:
            overdue = True
        elif (reminder.due_date - today).days <= DUE_SOON_DAYS:
            due_soon = True

    if reminder.due_mileage_km is not None:
        if current_mileage_km >= reminder.due_mileage_km:
            overdue = True
        elif reminder.due_mileage_km - current_mileage_km <= DUE_SOON_KM:
            due_soon = True

    if overdue:
        return "overdue"
    if due_soon:
        return "due_soon"
    return "ok"


_STATUS_RANK = {"overdue": 0, "due_soon": 1, "ok": 2}


def _to_read(reminder: Reminder, current_mileage_km: float, today: date) -> ReminderRead:
    return ReminderRead(
        id=required(reminder.id, "id"),
        title=reminder.title,
        notes=reminder.notes,
        due_date=reminder.due_date,
        due_mileage_km=reminder.due_mileage_km,
        recurrence_days=reminder.recurrence_days,
        recurrence_km=reminder.recurrence_km,
        completed_at=reminder.completed_at,
        status=compute_status(reminder, current_mileage_km, today),
    )


def list_active_reminders(db: Session) -> list[ReminderRead]:
    current_mileage_km = get_or_create_profile(db).current_mileage_km
    today = date.today()
    reminders = db.exec(select(Reminder).where(col(Reminder.completed_at).is_(None))).all()
    reads = [_to_read(r, current_mileage_km, today) for r in reminders]
    reads.sort(key=lambda r: _STATUS_RANK[r.status])
    return reads


def list_reminders(db: Session, completed: bool) -> list[ReminderRead]:
    if not completed:
        # By due date, then due km, a missing value first in each; the dashboard keeps
        # its by-status order.
        return sorted(
            list_active_reminders(db),
            key=lambda r: (
                r.due_date is not None,
                r.due_date or date.min,
                r.due_mileage_km is not None,
                r.due_mileage_km or 0,
                r.id,
            ),
        )
    current_mileage_km = get_or_create_profile(db).current_mileage_km
    today = date.today()
    reminders = db.exec(
        select(Reminder)
        .where(col(Reminder.completed_at).is_not(None))
        .order_by(col(Reminder.completed_at).desc(), col(Reminder.id).desc())
    ).all()
    return [_to_read(r, current_mileage_km, today) for r in reminders]


def _attachment_reads(attachments: list[Attachment]) -> list[AttachmentRead]:
    return [AttachmentRead.model_validate(a, from_attributes=True) for a in attachments]


def _completion_reads(
    db: Session, completions: list[ReminderCompletion]
) -> list[ReminderCompletionRead]:
    """Builds reads with batched queries for attachments and linked service entries."""
    completion_ids = [c.id for c in completions if c.id is not None]
    attachments: dict[int, list[Attachment]] = defaultdict(list)
    for attachment in db.exec(
        select(Attachment).where(col(Attachment.reminder_completion_id).in_(completion_ids))
    ).all():
        if attachment.reminder_completion_id is not None:
            attachments[attachment.reminder_completion_id].append(attachment)

    entry_ids = [c.service_entry_id for c in completions if c.service_entry_id is not None]
    entries = {
        entry.id: entry
        for entry in db.exec(select(ServiceEntry).where(col(ServiceEntry.id).in_(entry_ids))).all()
    }

    reads: list[ReminderCompletionRead] = []
    for completion in completions:
        completion_id = required(completion.id, "id")
        entry = entries.get(completion.service_entry_id) if completion.service_entry_id else None
        linked = None
        if entry is not None:
            linked = LinkedServiceEntry(
                id=required(entry.id, "id"),
                date=entry.date,
                type=entry.type,
                description=entry.description,
                cost_czk=(
                    round(entry.cost * entry.exchange_rate, 2) if entry.cost is not None else None
                ),
                is_draft=entry.is_draft,
            )
        reads.append(
            ReminderCompletionRead(
                id=completion_id,
                reminder_id=completion.reminder_id,
                date=completion.date,
                mileage_km=completion.mileage_km,
                note=completion.note,
                service_entry_id=completion.service_entry_id,
                service_entry=linked,
                attachments=_attachment_reads(attachments[completion_id]),
            )
        )
    return reads


def get_reminder_detail(db: Session, reminder: Reminder) -> ReminderDetail:
    reminder_id = required(reminder.id, "id")
    base = _to_read(reminder, get_or_create_profile(db).current_mileage_km, date.today())
    attachments = db.exec(select(Attachment).where(Attachment.reminder_id == reminder_id)).all()
    completions = db.exec(
        select(ReminderCompletion)
        .where(ReminderCompletion.reminder_id == reminder_id)
        .order_by(col(ReminderCompletion.date).desc(), col(ReminderCompletion.id).desc())
    ).all()
    return ReminderDetail(
        id=base.id,
        title=base.title,
        notes=base.notes,
        due_date=base.due_date,
        due_mileage_km=base.due_mileage_km,
        recurrence_days=base.recurrence_days,
        recurrence_km=base.recurrence_km,
        completed_at=base.completed_at,
        status=base.status,
        created_at=reminder.created_at,
        attachments=_attachment_reads(list(attachments)),
        completions=_completion_reads(db, list(completions)),
    )


def completion_read(db: Session, completion: ReminderCompletion) -> ReminderCompletionRead:
    return _completion_reads(db, [completion])[0]


def _ensure_not_duplicate(
    db: Session,
    title: str,
    due_date: date | None,
    due_mileage_km: float | None,
    exclude_id: int | None,
) -> None:
    # `== None` never matches in SQL, so a missing field needs IS NULL.
    due_date_col = col(Reminder.due_date)
    due_km_col = col(Reminder.due_mileage_km)
    query = select(Reminder).where(
        col(Reminder.completed_at).is_(None),
        due_date_col.is_(None) if due_date is None else due_date_col == due_date,
        due_km_col.is_(None) if due_mileage_km is None else due_km_col == due_mileage_km,
    )
    if exclude_id is not None:
        query = query.where(col(Reminder.id) != exclude_id)
    wanted = normalize_text(title)
    if any(normalize_text(r.title) == wanted for r in db.exec(query).all()):
        raise DuplicateEntryError(
            f"Aktivní připomínka „{title.strip()}“ se stejným termínem už existuje."
        )


def create_reminder(
    db: Session, data: ReminderCreate, *, allow_duplicate: bool = False
) -> ReminderRead:
    # A recurrence without its due field starts its first interval today / at the current km.
    updates: dict[str, object] = {}
    if data.due_date is None and data.recurrence_days is not None:
        updates["due_date"] = date.today() + timedelta(days=data.recurrence_days)
    if data.due_mileage_km is None and data.recurrence_km is not None:
        current_mileage_km = get_or_create_profile(db).current_mileage_km
        updates["due_mileage_km"] = current_mileage_km + data.recurrence_km
    data = data.model_copy(update=updates)
    if not allow_duplicate:
        _ensure_not_duplicate(
            db, data.title, data.due_date, data.due_mileage_km, exclude_id=None
        )
    reminder = Reminder.model_validate(data)
    db.add(reminder)
    db.commit()
    db.refresh(reminder)
    profile = get_or_create_profile(db)
    return _to_read(reminder, profile.current_mileage_km, date.today())


def update_reminder(
    db: Session, reminder: Reminder, data: ReminderCreate, *, allow_duplicate: bool = False
) -> ReminderRead:
    if not allow_duplicate:
        _ensure_not_duplicate(
            db, data.title, data.due_date, data.due_mileage_km, exclude_id=reminder.id
        )
    reminder.title = data.title
    reminder.notes = data.notes
    reminder.due_date = data.due_date
    reminder.due_mileage_km = data.due_mileage_km
    reminder.recurrence_days = data.recurrence_days
    reminder.recurrence_km = data.recurrence_km

    db.add(reminder)
    db.commit()
    db.refresh(reminder)
    profile = get_or_create_profile(db)
    return _to_read(reminder, profile.current_mileage_km, date.today())


def _check_completion_date(completion_date: date) -> None:
    if completion_date > date.today():
        raise UserInputError("Datum splnění nemůže být v budoucnosti.")


def _ensure_service_entry_exists(db: Session, service_entry_id: int | None) -> None:
    if service_entry_id is not None and db.get(ServiceEntry, service_entry_id) is None:
        raise UserInputError("Servisní záznam neexistuje.")


def complete_reminder(
    db: Session, reminder: Reminder, data: ReminderCompletionCreate | None = None
) -> ReminderCompleteResult:
    """Mark done and record the completion. If the reminder recurs, roll it forward instead
    of hiding it.

    The next due date / km is always today / the current mileage plus the interval,
    whatever the old due values were; the completion's own date and km are history only.
    """
    reminder_id = required(reminder.id, "id")
    if reminder.completed_at is not None:
        raise UserInputError("Připomínka už je hotová.")
    data = data or ReminderCompletionCreate()
    completion_date = data.date or date.today()
    _check_completion_date(completion_date)
    _ensure_service_entry_exists(db, data.service_entry_id)

    completion = ReminderCompletion(
        reminder_id=reminder_id,
        date=completion_date,
        mileage_km=data.mileage_km,
        note=data.note,
        service_entry_id=data.service_entry_id,
    )
    db.add(completion)

    rolled = False
    if reminder.recurrence_days is not None:
        reminder.due_date = date.today() + timedelta(days=reminder.recurrence_days)
        rolled = True
    if reminder.recurrence_km is not None:
        profile = get_or_create_profile(db)
        reminder.due_mileage_km = profile.current_mileage_km + reminder.recurrence_km
        rolled = True

    reminder.completed_at = None if rolled else datetime.now(UTC)

    db.add(reminder)
    db.commit()
    db.refresh(reminder)
    db.refresh(completion)
    profile = get_or_create_profile(db)
    return ReminderCompleteResult(
        reminder=_to_read(reminder, profile.current_mileage_km, date.today()),
        completion=completion_read(db, completion),
    )


def reopen_reminder(
    db: Session, reminder: Reminder, *, allow_duplicate: bool = False
) -> ReminderRead:
    if reminder.completed_at is None:
        raise UserInputError("Připomínka není hotová.")
    if not allow_duplicate:
        _ensure_not_duplicate(
            db, reminder.title, reminder.due_date, reminder.due_mileage_km, exclude_id=reminder.id
        )
    reminder.completed_at = None
    db.add(reminder)
    db.commit()
    db.refresh(reminder)
    profile = get_or_create_profile(db)
    return _to_read(reminder, profile.current_mileage_km, date.today())


def update_completion(
    db: Session, completion: ReminderCompletion, data: ReminderCompletionUpdate
) -> ReminderCompletionRead:
    _check_completion_date(data.date)
    completion.date = data.date
    completion.mileage_km = data.mileage_km
    completion.note = data.note
    db.add(completion)
    db.commit()
    db.refresh(completion)
    return completion_read(db, completion)


def link_completion(
    db: Session, completion: ReminderCompletion, service_entry_id: int | None
) -> ReminderCompletionRead:
    _ensure_service_entry_exists(db, service_entry_id)
    completion.service_entry_id = service_entry_id
    db.add(completion)
    db.commit()
    db.refresh(completion)
    return completion_read(db, completion)


def delete_completion(db: Session, completion: ReminderCompletion) -> None:
    completion_id = required(completion.id, "id")
    # The FK cascade removes the attachment rows; the files go after the commit.
    db.delete(completion)
    db.commit()
    storage.delete_dir(storage.completion_dir(completion_id))


def delete_reminder(db: Session, reminder: Reminder) -> None:
    reminder_id = required(reminder.id, "id")
    completion_ids = list(
        db.exec(
            select(ReminderCompletion.id).where(ReminderCompletion.reminder_id == reminder_id)
        ).all()
    )
    # The FK cascade removes completions and every attachment row; files go after the commit.
    db.delete(reminder)
    db.commit()
    storage.delete_dir(storage.reminder_dir(reminder_id))
    for completion_id in completion_ids:
        if completion_id is not None:
            storage.delete_dir(storage.completion_dir(completion_id))
