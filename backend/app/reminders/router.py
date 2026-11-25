from fastapi import APIRouter, HTTPException, status
from sqlmodel import Session

from app.core.database import DbSession
from app.core.duplicates import DuplicateEntryError
from app.core.security import CurrentUser
from app.reminders import service
from app.reminders.models import (
    Reminder,
    ReminderCompleteResult,
    ReminderCompletion,
    ReminderCompletionCreate,
    ReminderCompletionLink,
    ReminderCompletionRead,
    ReminderCompletionUpdate,
    ReminderCreate,
    ReminderDetail,
    ReminderRead,
)

router = APIRouter(prefix="/reminders", tags=["reminders"])


@router.get("", response_model=list[ReminderRead])
def list_reminders(
    user: CurrentUser, db: DbSession, completed: bool = False
) -> list[ReminderRead]:
    return service.list_reminders(db, completed)


@router.post("", response_model=ReminderRead, status_code=status.HTTP_201_CREATED)
def create_reminder(
    data: ReminderCreate, user: CurrentUser, db: DbSession, force: bool = False
) -> ReminderRead:
    try:
        return service.create_reminder(db, data, allow_duplicate=force)
    except DuplicateEntryError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


def _get_or_404(db: Session, reminder_id: int) -> Reminder:
    reminder = db.get(Reminder, reminder_id)
    if reminder is None:
        raise HTTPException(status_code=404, detail="Reminder not found")
    return reminder


@router.put("/{reminder_id}", response_model=ReminderRead)
def update_reminder(
    reminder_id: int, data: ReminderCreate, user: CurrentUser, db: DbSession, force: bool = False
) -> ReminderRead:
    reminder = _get_or_404(db, reminder_id)
    try:
        return service.update_reminder(db, reminder, data, allow_duplicate=force)
    except DuplicateEntryError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.get("/{reminder_id}", response_model=ReminderDetail)
def get_reminder(reminder_id: int, user: CurrentUser, db: DbSession) -> ReminderDetail:
    return service.get_reminder_detail(db, _get_or_404(db, reminder_id))


@router.post("/{reminder_id}/complete", response_model=ReminderCompleteResult)
def complete_reminder(
    reminder_id: int,
    user: CurrentUser,
    db: DbSession,
    data: ReminderCompletionCreate | None = None,
) -> ReminderCompleteResult:
    reminder = _get_or_404(db, reminder_id)
    try:
        return service.complete_reminder(db, reminder, data)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/{reminder_id}/reopen", response_model=ReminderRead)
def reopen_reminder(
    reminder_id: int, user: CurrentUser, db: DbSession, force: bool = False
) -> ReminderRead:
    reminder = _get_or_404(db, reminder_id)
    try:
        return service.reopen_reminder(db, reminder, allow_duplicate=force)
    except DuplicateEntryError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.delete("/{reminder_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_reminder(reminder_id: int, user: CurrentUser, db: DbSession) -> None:
    reminder = _get_or_404(db, reminder_id)
    service.delete_reminder(db, reminder)


completions_router = APIRouter(prefix="/reminder-completions", tags=["reminders"])


def _get_completion_or_404(db: Session, completion_id: int) -> ReminderCompletion:
    completion = db.get(ReminderCompletion, completion_id)
    if completion is None:
        raise HTTPException(status_code=404, detail="Completion not found")
    return completion


@completions_router.put("/{completion_id}", response_model=ReminderCompletionRead)
def update_completion(
    completion_id: int, data: ReminderCompletionUpdate, user: CurrentUser, db: DbSession
) -> ReminderCompletionRead:
    completion = _get_completion_or_404(db, completion_id)
    try:
        return service.update_completion(db, completion, data)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@completions_router.put("/{completion_id}/service-entry", response_model=ReminderCompletionRead)
def link_completion(
    completion_id: int, data: ReminderCompletionLink, user: CurrentUser, db: DbSession
) -> ReminderCompletionRead:
    completion = _get_completion_or_404(db, completion_id)
    try:
        return service.link_completion(db, completion, data.service_entry_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@completions_router.delete("/{completion_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_completion(completion_id: int, user: CurrentUser, db: DbSession) -> None:
    service.delete_completion(db, _get_completion_or_404(db, completion_id))
