from collections import defaultdict
from datetime import date

from sqlmodel import Session, col, select

from app.attachments import storage
from app.attachments.models import Attachment, AttachmentRead
from app.car.service import (
    recalculate_current_mileage,
    validate_mileage_consistency,
)
from app.core.duplicates import DuplicateEntryError, czech_date, normalize_text
from app.core.required import required
from app.currency.service import get_rate_for_date
from app.maintenance.models import (
    LinkedCompletion,
    ServiceEntry,
    ServiceEntryCreate,
    ServiceEntryRead,
)
from app.reminders.models import Reminder, ReminderCompletion


def _to_read(
    entry: ServiceEntry,
    attachments: list[Attachment],
    completions: list[LinkedCompletion],
) -> ServiceEntryRead:
    return ServiceEntryRead(
        id=required(entry.id, "id"),
        date=entry.date,
        mileage_km=entry.mileage_km,
        type=entry.type,
        description=entry.description,
        cost=entry.cost,
        currency=entry.currency,
        exchange_rate=entry.exchange_rate,
        cost_czk=round(entry.cost * entry.exchange_rate, 2) if entry.cost is not None else None,
        notes=entry.notes,
        is_draft=entry.is_draft,
        attachments=[AttachmentRead.model_validate(a, from_attributes=True) for a in attachments],
        completions=completions,
    )


def _completions_for(db: Session, entry_ids: list[int]) -> dict[int, list[LinkedCompletion]]:
    """Completions linked to the given entries, one query, ordered by date then id."""
    by_entry: dict[int, list[LinkedCompletion]] = defaultdict(list)
    rows = db.exec(
        select(ReminderCompletion, Reminder.title)
        .join(Reminder, col(Reminder.id) == col(ReminderCompletion.reminder_id))
        .where(col(ReminderCompletion.service_entry_id).in_(entry_ids))
        .order_by(col(ReminderCompletion.date), col(ReminderCompletion.id))
    ).all()
    for completion, title in rows:
        if completion.service_entry_id is not None:
            by_entry[completion.service_entry_id].append(
                LinkedCompletion(
                    id=required(completion.id, "id"),
                    reminder_id=completion.reminder_id,
                    reminder_title=title,
                    date=completion.date,
                )
            )
    return by_entry


def _attachments_for(db: Session, entry: ServiceEntry) -> list[Attachment]:
    entry_id = required(entry.id, "id")
    return list(db.exec(select(Attachment).where(Attachment.service_entry_id == entry_id)).all())


def _ensure_not_duplicate(
    db: Session,
    data: ServiceEntryCreate,
    entry_date: date,
    mileage_km: float,
    exclude_id: int | None,
) -> None:
    query = select(ServiceEntry).where(
        ServiceEntry.date == entry_date,
        ServiceEntry.mileage_km == mileage_km,
        ServiceEntry.type == data.type,
        col(ServiceEntry.is_draft).is_(False),
    )
    if exclude_id is not None:
        query = query.where(col(ServiceEntry.id) != exclude_id)
    wanted = normalize_text(data.description)
    if any(normalize_text(e.description) == wanted for e in db.exec(query).all()):
        raise DuplicateEntryError(
            f"Stejný servisní záznam z {czech_date(entry_date)} při {mileage_km:g} km už existuje."
        )


def _validate_complete(
    db: Session, data: ServiceEntryCreate, *, allow_duplicate: bool, exclude_id: int | None
) -> None:
    """Duplicate and mileage checks for a non-draft save; a draft skips both."""
    if data.is_draft:
        return
    entry_date = required(data.date, "date")
    mileage_km = required(data.mileage_km, "mileage_km")
    if not allow_duplicate:
        _ensure_not_duplicate(db, data, entry_date, mileage_km, exclude_id)
    validate_mileage_consistency(db, entry_date, mileage_km, exclude_service_id=exclude_id)


def create_entry(
    db: Session, data: ServiceEntryCreate, *, allow_duplicate: bool = False
) -> ServiceEntryRead:
    _validate_complete(db, data, allow_duplicate=allow_duplicate, exclude_id=None)
    exchange_rate = get_rate_for_date(db, data.currency, data.date)

    entry = ServiceEntry(
        date=data.date,
        mileage_km=data.mileage_km,
        type=data.type,
        description=data.description,
        cost=data.cost,
        currency=data.currency,
        exchange_rate=exchange_rate,
        notes=data.notes,
        is_draft=data.is_draft,
    )
    db.add(entry)
    db.commit()
    db.refresh(entry)
    recalculate_current_mileage(db)
    return _to_read(entry, [], [])


def update_entry(
    db: Session, entry: ServiceEntry, data: ServiceEntryCreate, *, allow_duplicate: bool = False
) -> ServiceEntryRead:
    entry_id = required(entry.id, "id")
    _validate_complete(db, data, allow_duplicate=allow_duplicate, exclude_id=entry_id)
    exchange_rate = entry.exchange_rate
    if data.date != entry.date or data.currency != entry.currency:
        exchange_rate = get_rate_for_date(db, data.currency, data.date)

    entry.date = data.date
    entry.mileage_km = data.mileage_km
    entry.type = data.type
    entry.description = data.description
    entry.cost = data.cost
    entry.currency = data.currency
    entry.exchange_rate = exchange_rate
    entry.notes = data.notes
    entry.is_draft = data.is_draft

    db.add(entry)
    db.commit()
    db.refresh(entry)
    recalculate_current_mileage(db)

    return _to_read(
        entry,
        _attachments_for(db, entry),
        _completions_for(db, [entry_id])[entry_id],
    )


def delete_entry(db: Session, entry: ServiceEntry) -> None:
    entry_id = required(entry.id, "id")
    for attachment in _attachments_for(db, entry):
        db.delete(attachment)
    db.delete(entry)
    db.commit()
    # Files go only after the commit, so a failed delete never leaves rows pointing at nothing.
    storage.delete_dir(storage.service_entry_dir(entry_id))
    recalculate_current_mileage(db)


def list_entries(db: Session) -> list[ServiceEntryRead]:
    # Drafts first (newest-created first), then complete entries by mileage.
    drafts = db.exec(
        select(ServiceEntry)
        .where(col(ServiceEntry.is_draft).is_(True))
        .order_by(col(ServiceEntry.created_at).desc(), col(ServiceEntry.id).desc())
    ).all()
    complete = db.exec(
        select(ServiceEntry)
        .where(col(ServiceEntry.is_draft).is_(False))
        .order_by(col(ServiceEntry.mileage_km).desc(), col(ServiceEntry.id).desc())
    ).all()
    entries = [*drafts, *complete]
    # One query for all attachments rather than one per entry.
    entry_ids = [entry.id for entry in entries if entry.id is not None]
    by_entry: dict[int, list[Attachment]] = defaultdict(list)
    for attachment in db.exec(
        select(Attachment).where(col(Attachment.service_entry_id).in_(entry_ids))
    ).all():
        if attachment.service_entry_id is not None:
            by_entry[attachment.service_entry_id].append(attachment)
    completions = _completions_for(db, entry_ids)
    return [
        _to_read(entry, by_entry[entry.id], completions[entry.id])
        for entry in entries
        if entry.id is not None
    ]
