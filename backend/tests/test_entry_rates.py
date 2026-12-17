from collections.abc import Generator
from datetime import date, timedelta

import pytest
from sqlmodel import Session, SQLModel, create_engine, select

from app.currency import service
from app.currency.models import Currency, CurrencyRateDaily
from app.currency.recalculate_rates import recalculate
from app.fuel.models import FuelEntry
from app.maintenance.models import ServiceEntry, ServiceType

TODAY = date.today()
FRIDAY = date(2026, 6, 5)
SATURDAY = date(2026, 6, 6)


class FakeCnb:
    """EUR costs 20 + day of month; days in `unfixed` answer with the last fixing before them."""

    def __init__(self) -> None:
        self.calls: list[date | None] = []
        self.unfixed: set[date] = set()
        self.down = False

    def __call__(self, day: date | None = None) -> str:
        self.calls.append(day)
        if self.down:
            raise ConnectionError("network down")
        fixing = min(day or TODAY, TODAY)
        while fixing in self.unfixed:
            fixing -= timedelta(days=1)
        return (
            f"{fixing:%d %b %Y} #1\nCountry|Currency|Amount|Code|Rate\n"
            f"EMU|euro|1|EUR|{20 + fixing.day}\nPoland|zloty|1|PLN|{5 + fixing.day}\n"
        )


@pytest.fixture
def cnb(monkeypatch: pytest.MonkeyPatch) -> FakeCnb:
    fake = FakeCnb()
    monkeypatch.setattr("app.currency.cnb_client.fetch_daily_text", fake)
    return fake


@pytest.fixture
def db() -> Generator[Session]:
    engine = create_engine("sqlite://")
    SQLModel.metadata.create_all(engine)
    with Session(engine) as session:
        yield session
    engine.dispose()


def _cached_days(db: Session) -> set[date]:
    return set(db.exec(select(CurrencyRateDaily.rate_date)).all())


def _payload(path: str, day: str, **extra: object) -> dict[str, object]:
    body: dict[str, object] = {"date": day, "mileage_km": 10000, "currency": "EUR"}
    if path == "/api/fuel-entries":
        body |= {"liters": 40, "price_per_liter": 1.5}
    else:
        body |= {"type": "tires", "cost": 100}
    return body | extra


both_logs = pytest.mark.parametrize("path", ["/api/fuel-entries", "/api/service-entries"])


@both_logs
def test_backfilled_entry_gets_the_rate_of_its_date(client, cnb, path):
    entry = client.post(path, json=_payload(path, "2026-03-10")).json()
    assert entry["exchange_rate"] == 30


@both_logs
def test_edit_keeps_the_rate_until_date_or_currency_changes(client, cnb, monkeypatch, path):
    entry = client.post(path, json=_payload(path, "2026-03-10")).json()
    url = f"{path}/{entry['id']}"

    with monkeypatch.context() as m:
        m.setattr("app.fuel.service.get_rate_for_date", None)
        m.setattr("app.maintenance.service.get_rate_for_date", None)
        noted = client.put(url, json=_payload(path, "2026-03-10", notes="oprava")).json()
    assert noted["exchange_rate"] == 30

    moved = client.put(url, json=_payload(path, "2026-03-12")).json()
    assert moved["exchange_rate"] == 32
    zloty = client.put(url, json=_payload(path, "2026-03-12", currency="PLN")).json()
    assert zloty["exchange_rate"] == 17
    crowns = client.put(url, json=_payload(path, "2026-03-12", currency="CZK")).json()
    assert crowns["exchange_rate"] == 1


def test_second_lookup_of_a_day_is_served_from_the_cache(db, cnb):
    day = date(2026, 3, 10)
    assert service.get_rate_for_date(db, Currency.EUR, day) == 30
    assert service.get_rate_for_date(db, Currency.PLN, day) == 15
    assert cnb.calls == [day]


def test_weekend_is_cached_under_both_the_fixing_and_the_requested_day(db, cnb):
    cnb.unfixed = {SATURDAY}
    assert service.get_rate_for_date(db, Currency.EUR, SATURDAY) == 25
    assert service.get_rate_for_date(db, Currency.EUR, SATURDAY) == 25
    assert service.get_rate_for_date(db, Currency.EUR, FRIDAY) == 25
    assert cnb.calls == [SATURDAY]


@pytest.mark.parametrize("day", [TODAY, TODAY + timedelta(days=30)])
def test_today_before_its_fixing_is_not_pinned_to_the_previous_one(db, cnb, day):
    yesterday = TODAY - timedelta(days=1)
    cnb.unfixed = {TODAY}
    assert service.get_rate_for_date(db, Currency.EUR, day) == 20 + yesterday.day
    assert _cached_days(db) == {yesterday}

    cnb.unfixed = set()
    assert service.get_rate_for_date(db, Currency.EUR, day) == 20 + TODAY.day
    assert _cached_days(db) == {yesterday, TODAY}


def test_daily_refresh_fills_the_cache_for_today(db, cnb):
    _ = service.list_rates(db)
    assert service.get_rate_for_date(db, Currency.EUR, TODAY) == 20 + TODAY.day
    assert cnb.calls == [None]


def test_failed_lookup_uses_the_nearest_older_rate_and_caches_nothing(db, cnb, monkeypatch):
    monkeypatch.setattr("app.currency.service.FETCH_RETRY_AFTER", timedelta(0))
    for day in (date(2026, 3, 1), date(2026, 3, 5), date(2026, 3, 20)):
        _ = service.get_rate_for_date(db, Currency.EUR, day)
    cached = _cached_days(db)

    cnb.down = True
    assert service.get_rate_for_date(db, Currency.EUR, date(2026, 3, 10)) == 25
    assert _cached_days(db) == cached

    cnb.down = False
    assert service.get_rate_for_date(db, Currency.EUR, date(2026, 3, 10)) == 30


@both_logs
def test_unreachable_cnb_does_not_break_saving(client, cnb, path):
    cnb.down = True
    response = client.post(path, json=_payload(path, "2026-03-10"))
    assert response.status_code == 201
    assert response.json()["exchange_rate"] == 25.20


def test_response_for_a_later_day_than_asked_is_refused(db, monkeypatch):
    monkeypatch.setattr(
        "app.currency.cnb_client.fetch_daily_text", lambda day=None: FakeCnb()(TODAY)
    )
    assert service.get_fixing_rates(db, date(2026, 3, 10)) == {}
    assert _cached_days(db) == set()


def test_day_before_the_first_fixing_is_never_fetched(db, cnb):
    assert service.get_fixing_rates(db, date(202, 1, 1)) == {}
    assert cnb.calls == []


def test_rates_endpoint_by_date(client, cnb):
    rates = client.get("/api/currency-rates?date=2026-03-10").json()
    assert len(rates) == 9
    assert {r["currency"]: r["rate_to_czk"] for r in rates}["EUR"] == 30
    assert client.get("/api/currency-rates?date=nonsense").status_code == 422


def test_recalculate_existing_entries(db, cnb):
    def fuel(day: date | None, currency: Currency) -> FuelEntry:
        return FuelEntry(
            date=day,
            currency=currency,
            exchange_rate=1.0 if currency == Currency.CZK else 24.0,
            is_draft=day is None,
        )

    dated = fuel(date(2026, 3, 10), Currency.EUR)
    undated = fuel(None, Currency.EUR)
    crowns = fuel(date(2026, 3, 10), Currency.CZK)
    tires = ServiceEntry(
        date=date(2026, 3, 11), type=ServiceType.tires, currency=Currency.EUR, exchange_rate=24.0
    )
    db.add_all([dated, undated, crowns, tires])
    db.commit()

    assert recalculate(db, apply=False) == (2, 0)
    assert dated.exchange_rate == 24.0

    assert recalculate(db, apply=True) == (2, 0)
    rates = [e.exchange_rate for e in (dated, undated, crowns, tires)]
    assert rates == [30, 24.0, 1.0, 31]
    assert recalculate(db, apply=True) == (0, 0)


def test_recalculate_leaves_entries_alone_when_cnb_is_down(db, cnb):
    cnb.down = True
    entry = FuelEntry(date=date(2026, 3, 10), currency=Currency.EUR, exchange_rate=24.0)
    db.add(entry)
    db.commit()
    assert recalculate(db, apply=True) == (0, 1)
    assert entry.exchange_rate == 24.0
