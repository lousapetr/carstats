import os
import tempfile
from collections.abc import Generator
from datetime import date

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, SQLModel, create_engine

# Settings refuses to construct without a session secret and the app imports
# below construct it, so this has to run before them.
os.environ.setdefault("CARSTATS_SESSION_SECRET", "test-" + "x" * 40)

# Import every model module so SQLModel.metadata is fully populated.
from app.attachments import models as _attachments_models  # noqa: E402, F401
from app.car import models as _car_models  # noqa: E402, F401
from app.core.database import enable_sqlite_foreign_keys, get_db  # noqa: E402
from app.core.security import get_current_user_email  # noqa: E402
from app.currency import models as _currency_models  # noqa: E402, F401
from app.fuel import models as _fuel_models  # noqa: E402, F401
from app.maintenance import models as _maintenance_models  # noqa: E402, F401
from app.reminders import models as _reminders_models  # noqa: E402, F401

# Every test that resolves a non-CZK exchange rate would otherwise trigger a
# real network call to the ČNB (see currency/service.py::_fetch_fixing)
# on a fresh temp DB. Stub it to a fixed sample so tests stay offline and
# deterministic; EUR is 25.0 (not the 25.20 default) to match the rate
# values existing tests already assert on.
CNB_SAMPLE_ROWS = """Country|Currency|Amount|Code|Rate
EMU|euro|1|EUR|25.0
Poland|zloty|1|PLN|5.85
Hungary|forint|100|HUF|6.35
United Kingdom|pound|1|GBP|29.80
Switzerland|franc|1|CHF|27.00
Sweden|krona|1|SEK|2.20
Norway|krone|1|NOK|2.10
Denmark|krone|1|DKK|3.38
Romania|leu|1|RON|5.05
"""


def cnb_text(day: date | None = None) -> str:
    """The stubbed ČNB response: the same rates for any day, dated as asked."""
    return f"{day or date.today():%d %b %Y} #1\n{CNB_SAMPLE_ROWS}"


@pytest.fixture(autouse=True)
def _stub_cnb_fetch(monkeypatch: pytest.MonkeyPatch) -> None:
    # The failed-fetch backoff lives in a module-level global, so reset it between
    # tests or one test's simulated outage suppresses the next test's fetch.
    monkeypatch.setattr("app.currency.service._last_failed_fetch_at", None)
    monkeypatch.setattr("app.currency.cnb_client.fetch_daily_text", cnb_text)


@pytest.fixture()
def client() -> Generator[TestClient]:
    db_fd, db_path = tempfile.mkstemp(suffix=".db")
    engine = create_engine(f"sqlite:///{db_path}", connect_args={"check_same_thread": False})
    enable_sqlite_foreign_keys(engine)
    SQLModel.metadata.create_all(engine)

    def override_get_db() -> Generator[Session]:
        with Session(engine) as session:
            yield session

    from app.main import app

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_current_user_email] = lambda: "test@example.com"

    with TestClient(app) as test_client:
        yield test_client

    app.dependency_overrides.clear()
    os.close(db_fd)
    os.remove(db_path)


@pytest.fixture()
def anon_client() -> Generator[TestClient]:
    """A client with no authenticated user, for testing the 401 path."""
    db_fd, db_path = tempfile.mkstemp(suffix=".db")
    engine = create_engine(f"sqlite:///{db_path}", connect_args={"check_same_thread": False})
    enable_sqlite_foreign_keys(engine)
    SQLModel.metadata.create_all(engine)

    def override_get_db() -> Generator[Session]:
        with Session(engine) as session:
            yield session

    from app.main import app

    app.dependency_overrides[get_db] = override_get_db

    with TestClient(app) as test_client:
        yield test_client

    app.dependency_overrides.clear()
    os.close(db_fd)
    os.remove(db_path)
