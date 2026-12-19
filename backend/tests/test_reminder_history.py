import io
from datetime import date, timedelta
from pathlib import Path

import pytest
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session

from app.attachments.models import Attachment
from app.core.config import settings


@pytest.fixture(autouse=True)
def _uploads(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> Path:
    monkeypatch.setattr(settings, "uploads_dir", str(tmp_path))
    return tmp_path


def _reminder(client, **fields):
    return client.post("/api/reminders", json={"title": "Pojištění", **fields}).json()


def _complete(client, reminder_id, body=None):
    return client.post(f"/api/reminders/{reminder_id}/complete", json=body)


def _upload(client, url):
    return client.post(url, files={"file": ("a.pdf", io.BytesIO(b"%PDF-1.4"), "application/pdf")})


def _service_entry(client, **fields):
    return client.post(
        "/api/service-entries",
        json={"date": "2026-08-02", "mileage_km": 10200, "type": "other", "cost": 80, **fields},
    ).json()


def test_complete_records_completion_with_defaults(client):
    reminder = _reminder(client)
    body = _complete(client, reminder["id"]).json()
    completion = body["completion"]
    assert completion["date"] == str(date.today())
    assert completion["mileage_km"] is None
    assert completion["note"] is None
    assert completion["attachments"] == []


def test_complete_records_explicit_values(client):
    reminder = _reminder(client)
    body = _complete(
        client, reminder["id"], {"date": "2026-08-01", "mileage_km": 12345, "note": "Allianz"}
    ).json()
    completion = body["completion"]
    assert (completion["date"], completion["mileage_km"], completion["note"]) == (
        "2026-08-01",
        12345,
        "Allianz",
    )


def test_complete_with_future_date_is_rejected(client):
    reminder = _reminder(client)
    future = str(date.today() + timedelta(days=1))
    response = _complete(client, reminder["id"], {"date": future})
    assert response.status_code == 400
    assert client.get(f"/api/reminders/{reminder['id']}").json()["completions"] == []


def test_complete_already_completed_is_rejected(client):
    reminder = _reminder(client)
    assert _complete(client, reminder["id"]).status_code == 200
    assert _complete(client, reminder["id"]).status_code == 400


def test_recurring_complete_rolls_forward_from_today_and_records(client):
    reminder = _reminder(client, due_date="2020-01-01", recurrence_days=30)
    body = _complete(client, reminder["id"], {"date": "2026-01-01"}).json()
    assert body["reminder"]["completed_at"] is None
    assert body["reminder"]["due_date"] == str(date.today() + timedelta(days=30))
    detail = client.get(f"/api/reminders/{reminder['id']}").json()
    assert len(detail["completions"]) == 1


def test_non_recurring_complete_closes_and_records(client):
    reminder = _reminder(client)
    body = _complete(client, reminder["id"]).json()
    assert body["reminder"]["completed_at"] is not None
    assert body["completion"]["reminder_id"] == reminder["id"]


def test_complete_without_body_still_works(client):
    reminder = _reminder(client)
    response = client.post(f"/api/reminders/{reminder['id']}/complete")
    assert response.status_code == 200


def test_list_completed_and_active_are_disjoint(client):
    done = _reminder(client, title="Hotové")
    _reminder(client, title="Aktivní")
    _complete(client, done["id"])
    assert [r["title"] for r in client.get("/api/reminders?completed=true").json()] == ["Hotové"]
    assert [r["title"] for r in client.get("/api/reminders").json()] == ["Aktivní"]


def test_reopen_completed_reminder(client):
    reminder = _reminder(client)
    _complete(client, reminder["id"])
    response = client.post(f"/api/reminders/{reminder['id']}/reopen")
    assert response.status_code == 200
    assert response.json()["completed_at"] is None
    assert [r["id"] for r in client.get("/api/reminders").json()] == [reminder["id"]]


def test_reopen_active_reminder_is_rejected(client):
    reminder = _reminder(client)
    assert client.post(f"/api/reminders/{reminder['id']}/reopen").status_code == 400


def test_reopen_conflicting_with_active_twin_needs_force(client):
    first = _reminder(client)
    _complete(client, first["id"])
    _reminder(client)
    assert client.post(f"/api/reminders/{first['id']}/reopen").status_code == 409
    assert client.post(f"/api/reminders/{first['id']}/reopen?force=true").status_code == 200


def test_detail_has_sorted_completions_attachments_and_linked_service(client):
    reminder = _reminder(client, due_date="2020-01-01", recurrence_days=30)
    for day in ("2026-03-01", "2026-05-01", "2026-04-01"):
        _complete(client, reminder["id"], {"date": day})
    _upload(client, f"/api/reminders/{reminder['id']}/attachments")
    detail = client.get(f"/api/reminders/{reminder['id']}").json()
    assert [c["date"] for c in detail["completions"]] == ["2026-05-01", "2026-04-01", "2026-03-01"]
    assert detail["attachments"][0]["filename"] == "a.pdf"

    entry = _service_entry(client, description="Olej")
    link = client.put(
        f"/api/reminder-completions/{detail['completions'][0]['id']}/service-entry",
        json={"service_entry_id": entry["id"]},
    )
    assert link.status_code == 200
    detail = client.get(f"/api/reminders/{reminder['id']}").json()
    linked = detail["completions"][0]["service_entry"]
    assert (linked["id"], linked["description"], linked["cost_czk"]) == (entry["id"], "Olej", 80)


def test_detail_missing_reminder_404s(client):
    assert client.get("/api/reminders/999").status_code == 404


def test_update_completion(client):
    reminder = _reminder(client)
    completion = _complete(client, reminder["id"]).json()["completion"]
    response = client.put(
        f"/api/reminder-completions/{completion['id']}",
        json={"date": "2026-02-02", "mileage_km": 500, "note": "x"},
    )
    assert response.status_code == 200
    assert response.json()["date"] == "2026-02-02"
    future = str(date.today() + timedelta(days=1))
    url = f"/api/reminder-completions/{completion['id']}"
    assert client.put(url, json={"date": future}).status_code == 400
    missing = client.put("/api/reminder-completions/999", json={"date": "2026-02-02"})
    assert missing.status_code == 404


def test_link_unlink_and_missing_service_entry(client):
    reminder = _reminder(client)
    completion = _complete(client, reminder["id"]).json()["completion"]
    url = f"/api/reminder-completions/{completion['id']}/service-entry"
    entry = _service_entry(client)
    assert client.put(url, json={"service_entry_id": entry["id"]}).json()["service_entry_id"] == (
        entry["id"]
    )
    assert client.put(url, json={"service_entry_id": None}).json()["service_entry_id"] is None
    assert client.put(url, json={"service_entry_id": 999}).status_code == 400


def test_deleting_linked_service_entry_unlinks_completion(client):
    reminder = _reminder(client)
    completion = _complete(client, reminder["id"]).json()["completion"]
    entry = _service_entry(client)
    client.put(
        f"/api/reminder-completions/{completion['id']}/service-entry",
        json={"service_entry_id": entry["id"]},
    )
    assert client.delete(f"/api/service-entries/{entry['id']}").status_code == 204
    detail = client.get(f"/api/reminders/{reminder['id']}").json()
    assert len(detail["completions"]) == 1
    assert detail["completions"][0]["service_entry_id"] is None
    assert detail["completions"][0]["service_entry"] is None


def test_upload_to_reminder_and_completion(client, _uploads):
    reminder = _reminder(client)
    completion = _complete(client, reminder["id"]).json()["completion"]
    first = _upload(client, f"/api/reminders/{reminder['id']}/attachments")
    second = _upload(client, f"/api/reminder-completions/{completion['id']}/attachments")
    assert first.status_code == second.status_code == 201
    assert (_uploads / "reminders" / str(reminder["id"])).is_dir()
    assert (_uploads / "completions" / str(completion["id"])).is_dir()
    assert client.get(f"/api/attachments/{first.json()['id']}/download").status_code == 200
    detail = client.get(f"/api/reminders/{reminder['id']}").json()
    assert len(detail["attachments"]) == 1
    assert len(detail["completions"][0]["attachments"]) == 1


def test_upload_to_missing_owner_404s(client):
    assert _upload(client, "/api/reminders/999/attachments").status_code == 404
    assert _upload(client, "/api/reminder-completions/999/attachments").status_code == 404


def test_delete_completion_removes_attachments_and_files(client, _uploads):
    reminder = _reminder(client)
    completion = _complete(client, reminder["id"]).json()["completion"]
    attachment = _upload(
        client, f"/api/reminder-completions/{completion['id']}/attachments"
    ).json()
    assert client.delete(f"/api/reminder-completions/{completion['id']}").status_code == 204
    assert client.get(f"/api/attachments/{attachment['id']}/download").status_code == 404
    assert not (_uploads / "completions" / str(completion["id"])).exists()
    assert client.delete(f"/api/reminder-completions/{completion['id']}").status_code == 404


def test_delete_reminder_removes_history_attachments_and_dirs(client, _uploads):
    reminder = _reminder(client, recurrence_days=30)
    completion = _complete(client, reminder["id"]).json()["completion"]
    entry = _service_entry(client)
    client.put(
        f"/api/reminder-completions/{completion['id']}/service-entry",
        json={"service_entry_id": entry["id"]},
    )
    own = _upload(client, f"/api/reminders/{reminder['id']}/attachments").json()
    nested = _upload(client, f"/api/reminder-completions/{completion['id']}/attachments").json()

    assert client.delete(f"/api/reminders/{reminder['id']}").status_code == 204
    for attachment in (own, nested):
        assert client.get(f"/api/attachments/{attachment['id']}/download").status_code == 404
    assert not (_uploads / "reminders" / str(reminder["id"])).exists()
    assert not (_uploads / "completions" / str(completion["id"])).exists()
    assert [e["id"] for e in client.get("/api/service-entries").json()] == [entry["id"]]


def test_attachment_requires_exactly_one_owner(client):
    from app.core.database import get_db
    from app.main import app

    reminder = _reminder(client)
    entry = _service_entry(client)
    session = next(app.dependency_overrides[get_db]())
    with Session(session.get_bind()) as db:
        for owners in ({}, {"reminder_id": reminder["id"], "service_entry_id": entry["id"]}):
            db.add(Attachment(filename="a", content_type="x", path="p", **owners))
            with pytest.raises(IntegrityError):
                db.commit()
            db.rollback()


def test_complete_with_service_entry_links_it(client):
    reminder = _reminder(client)
    entry = _service_entry(client, description="Olej")
    body = _complete(client, reminder["id"], {"service_entry_id": entry["id"]}).json()
    assert body["completion"]["service_entry_id"] == entry["id"]
    assert body["completion"]["service_entry"]["description"] == "Olej"
    detail = client.get(f"/api/reminders/{reminder['id']}").json()
    assert detail["completions"][0]["service_entry"]["id"] == entry["id"]


def test_complete_with_missing_service_entry_persists_nothing(client):
    reminder = _reminder(client, due_date="2020-01-01", recurrence_days=30)
    response = _complete(client, reminder["id"], {"service_entry_id": 999})
    assert response.status_code == 400
    assert response.json()["detail"] == "Servisní záznam neexistuje."
    detail = client.get(f"/api/reminders/{reminder['id']}").json()
    assert detail["completions"] == []
    assert detail["due_date"] == "2020-01-01"
    assert detail["completed_at"] is None


def test_two_completions_can_link_the_same_service_entry(client):
    entry = _service_entry(client)
    first = _reminder(client, title="Olej")
    second = _reminder(client, title="Filtr")
    for reminder in (first, second):
        body = _complete(client, reminder["id"], {"service_entry_id": entry["id"]}).json()
        assert body["completion"]["service_entry_id"] == entry["id"]


def _entry_completions(client, entry_id):
    entries = client.get("/api/service-entries").json()
    return next(e for e in entries if e["id"] == entry_id)["completions"]


def test_service_entry_list_carries_linked_completions(client):
    entry = _service_entry(client)
    other = _service_entry(client, mileage_km=10300)
    assert entry["completions"] == []
    first = _reminder(client, title="Olej")
    second = _reminder(client, title="Filtr")
    _complete(client, first["id"], {"date": "2026-08-05", "service_entry_id": entry["id"]})
    _complete(client, second["id"], {"date": "2026-08-01", "service_entry_id": entry["id"]})
    linked = _entry_completions(client, entry["id"])
    assert [(c["reminder_title"], c["date"]) for c in linked] == [
        ("Filtr", "2026-08-01"),
        ("Olej", "2026-08-05"),
    ]
    assert linked[0]["reminder_id"] == second["id"]
    assert set(linked[0]) == {"id", "reminder_id", "reminder_title", "date"}
    assert _entry_completions(client, other["id"]) == []


def test_service_entry_completions_follow_link_changes(client):
    entry = _service_entry(client)
    reminder = _reminder(client)
    completion = _complete(client, reminder["id"], {"service_entry_id": entry["id"]}).json()[
        "completion"
    ]
    url = f"/api/reminder-completions/{completion['id']}"
    assert len(_entry_completions(client, entry["id"])) == 1
    client.put(f"{url}/service-entry", json={"service_entry_id": None})
    assert _entry_completions(client, entry["id"]) == []
    client.put(f"{url}/service-entry", json={"service_entry_id": entry["id"]})
    assert len(_entry_completions(client, entry["id"])) == 1
    assert client.delete(url).status_code == 204
    assert _entry_completions(client, entry["id"]) == []


def test_deleting_service_entry_drops_it_from_completion_not_history(client):
    entry = _service_entry(client)
    reminder = _reminder(client)
    _complete(client, reminder["id"], {"service_entry_id": entry["id"]})
    client.delete(f"/api/service-entries/{entry['id']}")
    assert client.get("/api/service-entries").json() == []


def test_service_entry_update_response_carries_completions(client):
    entry = _service_entry(client)
    reminder = _reminder(client, title="Olej")
    _complete(client, reminder["id"], {"service_entry_id": entry["id"]})
    updated = client.put(
        f"/api/service-entries/{entry['id']}",
        json={"date": "2026-08-02", "mileage_km": 10200, "type": "other", "cost": 90},
    ).json()
    assert [c["reminder_title"] for c in updated["completions"]] == ["Olej"]


def test_service_entry_list_query_count_is_constant(client):
    from sqlalchemy import event
    from sqlalchemy.engine import Engine

    engine = Engine
    counts: list[int] = []

    def measure() -> int:
        n = 0

        def count(*_args):
            nonlocal n
            n += 1

        event.listen(engine, "before_cursor_execute", count)
        try:
            client.get("/api/service-entries")
        finally:
            event.remove(engine, "before_cursor_execute", count)
        return n

    entry = _service_entry(client)
    _complete(client, _reminder(client)["id"], {"service_entry_id": entry["id"]})
    counts.append(measure())
    for i in range(3):
        extra = _service_entry(client, mileage_km=20000 + i)
        _complete(client, _reminder(client, title=f"R{i}")["id"], {"service_entry_id": extra["id"]})
    counts.append(measure())
    assert counts[0] == counts[1]
