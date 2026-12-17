from pathlib import Path

import pytest
from alembic.autogenerate import compare_metadata
from alembic.config import Config
from alembic.migration import MigrationContext
from sqlalchemy import create_engine, text
from sqlmodel import Session, SQLModel, col, select

from alembic import command
from app.core.config import settings
from app.maintenance.models import ServiceEntry, ServiceType

BACKEND_DIR = Path(__file__).resolve().parent.parent


@pytest.fixture
def migrated_db_url(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> str:
    url = f"sqlite:///{tmp_path / 'migrated.db'}"
    # env.py reads the URL from settings; no ini file so fileConfig() leaves logging alone.
    monkeypatch.setattr(settings, "database_url", url)
    config = Config()
    config.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    command.upgrade(config, "head")
    return url


def test_migrations_match_models(migrated_db_url: str) -> None:
    engine = create_engine(migrated_db_url)
    with engine.connect() as connection:
        diff = compare_metadata(MigrationContext.configure(connection), SQLModel.metadata)
    engine.dispose()
    assert diff == []


def test_migrated_schema_accepts_every_service_type(migrated_db_url: str) -> None:
    engine = create_engine(migrated_db_url)
    with Session(engine) as session:
        session.add_all(ServiceEntry(type=service_type) for service_type in ServiceType)
        session.commit()
    with Session(engine) as session:
        stored = session.exec(select(ServiceEntry.type).order_by(col(ServiceEntry.id))).all()
    engine.dispose()
    assert stored == list(ServiceType)


def test_draft_downgrade_deletes_drafts_and_their_files(
    migrated_db_url: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    uploads = tmp_path / "uploads"
    monkeypatch.setattr(settings, "uploads_dir", str(uploads))
    for entry_id in (1, 2):
        (uploads / str(entry_id)).mkdir(parents=True)
        (uploads / str(entry_id) / "f.pdf").write_bytes(b"x")
    engine = create_engine(migrated_db_url)
    with engine.begin() as connection:
        for entry_id, is_draft in ((1, True), (2, False)):
            connection.execute(
                text(
                    "INSERT INTO serviceentry (id, date, mileage_km, type, cost, currency,"
                    " exchange_rate, created_at, is_draft)"
                    " VALUES (:id, '2026-08-01', 1000, 'other', 5, 'CZK', 1, '2026-08-01', :d)"
                ),
                {"id": entry_id, "d": is_draft},
            )
            connection.execute(
                text(
                    "INSERT INTO attachment (service_entry_id, filename, content_type, path,"
                    " uploaded_at) VALUES (:id, 'f.pdf', 'application/pdf', :p, '2026-08-01')"
                ),
                {"id": entry_id, "p": f"{entry_id}/f.pdf"},
            )
    engine.dispose()

    config = Config()
    config.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    command.downgrade(config, "0add10e08f48")

    engine = create_engine(migrated_db_url)
    with engine.connect() as connection:
        ids = connection.execute(text("SELECT id FROM serviceentry")).scalars().all()
        attached = connection.execute(text("SELECT service_entry_id FROM attachment")).all()
    engine.dispose()
    assert ids == [2]
    assert [row[0] for row in attached] == [2]
    assert not (uploads / "1").exists()
    assert (uploads / "2" / "f.pdf").exists()


def _alembic_config() -> Config:
    config = Config()
    config.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    return config


def test_reminder_history_upgrade_backfills_completed_reminders(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    url = f"sqlite:///{tmp_path / 'backfill.db'}"
    monkeypatch.setattr(settings, "database_url", url)
    config = _alembic_config()
    command.upgrade(config, "a3f1c8e27b90")
    engine = create_engine(url)
    with engine.begin() as connection:
        for reminder_id, completed_at in ((1, "2026-05-04 10:00:00"), (2, None)):
            connection.execute(
                text(
                    "INSERT INTO reminder (id, title, completed_at, created_at)"
                    " VALUES (:id, 'r', :c, '2026-01-01 00:00:00')"
                ),
                {"id": reminder_id, "c": completed_at},
            )
    engine.dispose()

    command.upgrade(config, "head")

    engine = create_engine(url)
    with engine.connect() as connection:
        rows = connection.execute(
            text("SELECT reminder_id, date, mileage_km, note FROM remindercompletion")
        ).all()
    engine.dispose()
    assert [tuple(row) for row in rows] == [(1, "2026-05-04", None, None)]


def test_reminder_history_downgrade_drops_its_attachments_and_files(
    migrated_db_url: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    uploads = tmp_path / "uploads"
    monkeypatch.setattr(settings, "uploads_dir", str(uploads))
    paths = {
        "service": "1/f.pdf",
        "reminder": "reminders/1/f.pdf",
        "completion": "completions/1/f.pdf",
    }
    for relative in paths.values():
        (uploads / relative).parent.mkdir(parents=True, exist_ok=True)
        (uploads / relative).write_bytes(b"x")
    engine = create_engine(migrated_db_url)
    with engine.begin() as connection:
        connection.execute(
            text(
                "INSERT INTO serviceentry (id, date, mileage_km, type, cost, currency,"
                " exchange_rate, created_at, is_draft)"
                " VALUES (1, '2026-08-01', 1000, 'other', 5, 'CZK', 1, '2026-08-01', 0)"
            )
        )
        connection.execute(
            text("INSERT INTO reminder (id, title, created_at) VALUES (1, 'r', '2026-01-01')")
        )
        connection.execute(
            text(
                "INSERT INTO remindercompletion (id, reminder_id, date, created_at)"
                " VALUES (1, 1, '2026-08-01', '2026-08-01')"
            )
        )
        for column, key in (
            ("service_entry_id", "service"),
            ("reminder_id", "reminder"),
            ("reminder_completion_id", "completion"),
        ):
            connection.execute(
                text(
                    f"INSERT INTO attachment ({column}, filename, content_type, path,"
                    " uploaded_at) VALUES (1, 'f.pdf', 'application/pdf', :p, '2026-08-01')"
                ),
                {"p": paths[key]},
            )
    engine.dispose()

    command.downgrade(_alembic_config(), "a3f1c8e27b90")

    engine = create_engine(migrated_db_url)
    with engine.connect() as connection:
        remaining = connection.execute(text("SELECT path FROM attachment")).scalars().all()
    engine.dispose()
    assert remaining == [paths["service"]]
    assert (uploads / paths["service"]).exists()
    assert not (uploads / "reminders" / "1").exists()
    assert not (uploads / "completions" / "1").exists()
