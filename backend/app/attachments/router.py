from fastapi import APIRouter, HTTPException, UploadFile, status
from fastapi.responses import FileResponse
from sqlmodel import Session

from app.attachments import storage
from app.attachments.models import Attachment, AttachmentRead
from app.core.database import DbSession
from app.core.security import CurrentUser
from app.maintenance.models import ServiceEntry
from app.reminders.models import Reminder, ReminderCompletion

router = APIRouter(tags=["attachments"])


def _store_upload(
    db: Session,
    owner_dir: str,
    upload: UploadFile,
    *,
    service_entry_id: int | None = None,
    reminder_id: int | None = None,
    reminder_completion_id: int | None = None,
) -> Attachment:
    try:
        relative_path, filename, content_type = storage.save_file(owner_dir, upload)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    attachment = Attachment(
        service_entry_id=service_entry_id,
        reminder_id=reminder_id,
        reminder_completion_id=reminder_completion_id,
        filename=filename,
        content_type=content_type,
        path=relative_path,
    )
    db.add(attachment)
    db.commit()
    db.refresh(attachment)
    return attachment


@router.post(
    "/service-entries/{entry_id}/attachments",
    response_model=AttachmentRead,
    status_code=status.HTTP_201_CREATED,
)
async def upload_attachment(
    entry_id: int, file: UploadFile, user: CurrentUser, db: DbSession
) -> Attachment:
    if db.get(ServiceEntry, entry_id) is None:
        raise HTTPException(status_code=404, detail="Service entry not found")
    return _store_upload(db, storage.service_entry_dir(entry_id), file, service_entry_id=entry_id)


@router.post(
    "/reminders/{reminder_id}/attachments",
    response_model=AttachmentRead,
    status_code=status.HTTP_201_CREATED,
)
async def upload_reminder_attachment(
    reminder_id: int, file: UploadFile, user: CurrentUser, db: DbSession
) -> Attachment:
    if db.get(Reminder, reminder_id) is None:
        raise HTTPException(status_code=404, detail="Reminder not found")
    return _store_upload(db, storage.reminder_dir(reminder_id), file, reminder_id=reminder_id)


@router.post(
    "/reminder-completions/{completion_id}/attachments",
    response_model=AttachmentRead,
    status_code=status.HTTP_201_CREATED,
)
async def upload_completion_attachment(
    completion_id: int, file: UploadFile, user: CurrentUser, db: DbSession
) -> Attachment:
    if db.get(ReminderCompletion, completion_id) is None:
        raise HTTPException(status_code=404, detail="Completion not found")
    return _store_upload(
        db,
        storage.completion_dir(completion_id),
        file,
        reminder_completion_id=completion_id,
    )


@router.get("/attachments/{attachment_id}/download")
def download_attachment(attachment_id: int, user: CurrentUser, db: DbSession) -> FileResponse:
    attachment = db.get(Attachment, attachment_id)
    if attachment is None:
        raise HTTPException(status_code=404, detail="Attachment not found")
    path = storage.absolute_path(attachment.path)
    if not path.exists():
        raise HTTPException(status_code=404, detail="File missing on disk")
    return FileResponse(path, media_type=attachment.content_type, filename=attachment.filename)


@router.delete("/attachments/{attachment_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_attachment(attachment_id: int, user: CurrentUser, db: DbSession) -> None:
    attachment = db.get(Attachment, attachment_id)
    if attachment is None:
        raise HTTPException(status_code=404, detail="Attachment not found")
    storage.delete_file(attachment.path)
    db.delete(attachment)
    db.commit()
