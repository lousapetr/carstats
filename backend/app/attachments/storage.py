import shutil
import uuid
from pathlib import Path

from fastapi import UploadFile

from app.core.config import settings
from app.core.errors import UserInputError

MAX_UPLOAD_BYTES = 20 * 1024 * 1024
# Uploads stop while the data volume, which also holds the SQLite DB, has less free.
MIN_FREE_BYTES = 1024 * 1024 * 1024
# Leaves room for the uuid prefix within the filesystem's 255-byte name limit.
MAX_FILENAME_BYTES = 200
_CHUNK_BYTES = 1024 * 1024
# PDF readers accept the header anywhere in the first 1024 bytes.
_SNIFF_BYTES = 1024
_HEIC_BRANDS = {b"heic", b"heix", b"heim", b"heis", b"hevc", b"hevx"}
_HEIF_BRANDS = {b"mif1", b"msf1"}


def _sniff_content_type(head: bytes) -> str | None:
    """The type the leading bytes identify, or None if it is not an allowed one."""
    if head.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if head.startswith(b"RIFF") and head[8:12] == b"WEBP":
        return "image/webp"
    if head[4:8] == b"ftyp":
        if head[8:12] in _HEIC_BRANDS:
            return "image/heic"
        if head[8:12] in _HEIF_BRANDS:
            return "image/heif"
    if b"%PDF-" in head:
        return "application/pdf"
    return None


def _safe_filename(raw: str | None) -> str:
    name = Path(raw or "").name or "file"
    if len(name.encode()) <= MAX_FILENAME_BYTES:
        return name
    suffix = Path(name).suffix
    if len(suffix.encode()) > 10:
        suffix = ""
    stem = name.encode()[: MAX_FILENAME_BYTES - len(suffix.encode())]
    return stem.decode(errors="ignore") + suffix


def save_file(owner_dir: str, upload: UploadFile) -> tuple[str, str, str]:
    """Save an uploaded file under uploads_dir/<owner_dir>/.

    Streams in chunks and stops at MAX_UPLOAD_BYTES so a mis-picked huge
    file can neither be read whole into memory nor fill the data volume
    that also holds the SQLite DB.

    Returns (relative_path, filename, content_type), the type being detected
    from the content; the one the client declares is ignored.
    """
    content_type = _sniff_content_type(upload.file.read(_SNIFF_BYTES))
    if content_type is None:
        raise UserInputError("Nepodporovaný typ souboru (povolené: PDF, JPEG, PNG, WebP, HEIC)")
    _ = upload.file.seek(0)

    target_dir = Path(settings.uploads_dir) / owner_dir
    target_dir.mkdir(parents=True, exist_ok=True)
    if shutil.disk_usage(target_dir).free < MIN_FREE_BYTES:
        raise UserInputError("Na serveru dochází místo, přílohu nelze nahrát")

    safe_name = _safe_filename(upload.filename)
    stored_name = f"{uuid.uuid4().hex}_{safe_name}"
    dest = target_dir / stored_name

    written = 0
    try:
        with dest.open("wb") as fh:
            while chunk := upload.file.read(_CHUNK_BYTES):
                written += len(chunk)
                if written > MAX_UPLOAD_BYTES:
                    raise UserInputError(
                        f"Soubor je příliš velký (max {MAX_UPLOAD_BYTES // (1024 * 1024)} MB)"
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
