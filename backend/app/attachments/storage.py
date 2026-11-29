import shutil
import uuid
from pathlib import Path

from fastapi import UploadFile

from app.core.config import settings
from app.core.errors import UserInputError

MAX_UPLOAD_BYTES = 20 * 1024 * 1024
# Mirrors the accept="image/*,application/pdf" hint on AttachmentUploader,
# which is only a file-picker filter and enforces nothing.
ALLOWED_CONTENT_TYPES = {
    "application/pdf",
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/heic",
    "image/heif",
}
_CHUNK_BYTES = 1024 * 1024


def save_file(owner_dir: str, upload: UploadFile) -> tuple[str, str, str]:
    """Save an uploaded file under uploads_dir/<owner_dir>/.

    Streams in chunks and stops at MAX_UPLOAD_BYTES so a mis-picked huge
    file can neither be read whole into memory nor fill the data volume
    that also holds the SQLite DB.

    Returns (relative_path, filename, content_type).
    """
    content_type = upload.content_type or "application/octet-stream"
    if content_type not in ALLOWED_CONTENT_TYPES:
        raise UserInputError(f"Nepodporovaný typ souboru: {content_type}")

    target_dir = Path(settings.uploads_dir) / owner_dir
    target_dir.mkdir(parents=True, exist_ok=True)

    safe_name = Path(upload.filename or "file").name
    stored_name = f"{uuid.uuid4().hex}_{safe_name}"
    dest = target_dir / stored_name

    written = 0
    try:
        with dest.open("wb") as fh:
            while chunk := upload.file.read(_CHUNK_BYTES):
                written += len(chunk)
                if written > MAX_UPLOAD_BYTES:
                    raise UserInputError(
                        "Soubor je příliš velký "
                        f"(max {MAX_UPLOAD_BYTES // (1024 * 1024)} MB)"
                    )
                _ = fh.write(chunk)
    except BaseException:
        dest.unlink(missing_ok=True)
        raise

    relative_path = f"{owner_dir}/{stored_name}"
    return relative_path, safe_name, content_type


def absolute_path(relative_path: str) -> Path:
    return Path(settings.uploads_dir) / relative_path


def delete_file(relative_path: str) -> None:
    path = absolute_path(relative_path)
    path.unlink(missing_ok=True)


def service_entry_dir(service_entry_id: int) -> str:
    return str(service_entry_id)


def reminder_dir(reminder_id: int) -> str:
    return f"reminders/{reminder_id}"


def completion_dir(completion_id: int) -> str:
    return f"completions/{completion_id}"


def delete_dir(owner_dir: str) -> None:
    shutil.rmtree(Path(settings.uploads_dir) / owner_dir, ignore_errors=True)
