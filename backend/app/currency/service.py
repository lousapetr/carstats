import logging
from datetime import UTC, date, datetime, timedelta

from sqlalchemy.dialects.sqlite import insert
from sqlmodel import Session, col, select

from app.currency import cnb_client
from app.currency.models import (
    DEFAULT_RATES_TO_CZK,
    Currency,
    CurrencyRate,
    CurrencyRateDaily,
    CurrencyRateRead,
)

logger = logging.getLogger(__name__)

# Seeded rows carry this instead of "now" so a table that has only ever been
# seeded never looks like it holds a real fixing. `updated_at` therefore means
# "when the ČNB last told us this rate", which is what the freshness check below
# needs to know.
SEEDED_AT = datetime(1970, 1, 1, tzinfo=UTC)

# How long a failed fetch suppresses the next attempt. Without it, every request
# made while ČNB is unreachable pays the HTTP client's full timeout again.
FETCH_RETRY_AFTER = timedelta(minutes=15)

# ČNB has no fixing before this day, so asking for one is pointless.
FIRST_FIXING_DATE = date(1991, 1, 1)

_last_failed_fetch_at: datetime | None = None


def _get_or_seed_row(db: Session, currency: Currency) -> CurrencyRate:
    row = db.exec(select(CurrencyRate).where(CurrencyRate.currency == currency)).first()
    if row is None:
        row = CurrencyRate(
            currency=currency,
            rate_to_czk=DEFAULT_RATES_TO_CZK[currency],
            updated_at=SEEDED_AT,
        )
        db.add(row)
        db.commit()
        db.refresh(row)
    return row


def update_rate(db: Session, currency: Currency, rate_to_czk: float) -> CurrencyRate:
    row = _get_or_seed_row(db, currency)
    row.rate_to_czk = rate_to_czk
    row.updated_at = datetime.now(UTC)
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


def _fetch_fixing(day: date | None = None) -> cnb_client.Fixing | None:
    """The fixing valid on `day` (default: the latest), or None on any failure,
    which also suppresses further attempts for FETCH_RETRY_AFTER.
    """
    global _last_failed_fetch_at

    now = datetime.now(UTC)
    if _last_failed_fetch_at is not None and now - _last_failed_fetch_at < FETCH_RETRY_AFTER:
        return None
    try:
        fixing = cnb_client.parse_fixing(cnb_client.fetch_daily_text(day))
        if not fixing.rates:
            raise ValueError("no known currencies in the response")
        if day is not None and fixing.date > day:
            raise ValueError(f"asked for {day}, got the fixing of {fixing.date}")
    except Exception as exc:
        # Deliberately broad: this is a best-effort fetch whose contract is to
        # fall back to the cached rates on *any* failure. Letting one escape would
        # 500 the entry creation it runs inside, which is the app's whole job.
        _last_failed_fetch_at = now
        # Say so: entries snapshot the rate at write time, so a fallback rate
        # gets baked into everything logged until the retry lands.
        logger.warning("ČNB rate fetch failed, keeping cached rates: %s", exc, exc_info=True)
        return None
    _last_failed_fetch_at = None
    return fixing


def _cache_daily_rates(db: Session, rate_date: date, rates: dict[Currency, float]) -> None:
    now = datetime.now(UTC)
    # Concurrent requests may fetch the same day, so an existing row is not an error.
    statement = insert(CurrencyRateDaily).on_conflict_do_nothing()
    rows = [
        {"rate_date": rate_date, "currency": currency, "rate_to_czk": rate, "fetched_at": now}
        for currency, rate in rates.items()
    ]
    _ = db.connection().execute(statement, rows)
    db.commit()


def _ensure_rates_fresh(db: Session) -> None:
    """Fetch the latest ČNB fixing at most once per calendar day, so requests for
    the current rates share one cached fetch instead of hitting the network each
    time (or on a fixed schedule regardless of whether the app is even used that day).
    """
    latest = db.exec(select(CurrencyRate).order_by(col(CurrencyRate.updated_at).desc())).first()
    if latest is not None and latest.updated_at.date() >= datetime.now(UTC).date():
        return
    fixing = _fetch_fixing()
    if fixing is None:
        return
    _cache_daily_rates(db, fixing.date, fixing.rates)
    for currency, rate in fixing.rates.items():
        if currency in DEFAULT_RATES_TO_CZK:
            _ = update_rate(db, currency, rate)


def list_rates(db: Session) -> list[CurrencyRate]:
    _ensure_rates_fresh(db)
    for currency in DEFAULT_RATES_TO_CZK:
        _ = _get_or_seed_row(db, currency)
    return list(db.exec(select(CurrencyRate).order_by(CurrencyRate.currency)).all())


def get_rate(db: Session, currency: Currency) -> float:
    if currency == Currency.CZK:
        return 1.0
    _ensure_rates_fresh(db)
    return _get_or_seed_row(db, currency).rate_to_czk


def get_fixing_rates(db: Session, day: date) -> dict[Currency, float]:
    """ČNB rates valid on `day`, from the cache or fetched into it; empty when unavailable.

    Today's fixing comes out around 14:30 and ČNB answers with the previous one until
    then. That one is used but cached only under its own date, so today is asked again.
    """
    today = date.today()
    day = min(day, today)
    if day < FIRST_FIXING_DATE:
        return {}
    cached = db.exec(select(CurrencyRateDaily).where(CurrencyRateDaily.rate_date == day)).all()
    if cached:
        return {row.currency: row.rate_to_czk for row in cached}
    fixing = _fetch_fixing(day)
    if fixing is None:
        return {}
    _cache_daily_rates(db, fixing.date, fixing.rates)
    if fixing.date < day < today:
        _cache_daily_rates(db, day, fixing.rates)
    return fixing.rates


def _fallback_rate(db: Session, currency: Currency, day: date) -> float:
    """The nearest older cached rate, else the current (or seeded) one."""
    older = db.exec(
        select(CurrencyRateDaily)
        .where(CurrencyRateDaily.currency == currency, CurrencyRateDaily.rate_date <= day)
        .order_by(col(CurrencyRateDaily.rate_date).desc())
    ).first()
    return older.rate_to_czk if older is not None else get_rate(db, currency)


def get_rate_for_date(db: Session, currency: Currency, day: date | None) -> float:
    """The rate to snapshot on an entry dated `day`; an undated draft takes the current one."""
    if currency == Currency.CZK:
        return 1.0
    if day is None:
        return get_rate(db, currency)
    rate = get_fixing_rates(db, day).get(currency)
    return rate if rate is not None else _fallback_rate(db, currency, day)


def list_rates_for_date(db: Session, day: date) -> list[CurrencyRateRead]:
    rates = get_fixing_rates(db, day)
    return [
        CurrencyRateRead(
            currency=currency,
            rate_to_czk=rates[currency]
            if currency in rates
            else _fallback_rate(db, currency, day),
        )
        for currency in sorted(DEFAULT_RATES_TO_CZK)
    ]
