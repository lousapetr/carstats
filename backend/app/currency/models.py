from datetime import UTC, datetime
from datetime import date as date_type
from enum import StrEnum
from typing import ClassVar

from sqlmodel import Field, SQLModel, UniqueConstraint


class Currency(StrEnum):
    CZK = "CZK"
    EUR = "EUR"
    PLN = "PLN"
    HUF = "HUF"
    GBP = "GBP"
    CHF = "CHF"
    SEK = "SEK"
    NOK = "NOK"
    DKK = "DKK"
    RON = "RON"


# Starting presets (approximate 2025 averages) — editable in Settings.
# CZK itself is not stored: its rate is always 1.0.
DEFAULT_RATES_TO_CZK: dict[Currency, float] = {
    Currency.EUR: 25.20,
    Currency.GBP: 29.80,
    Currency.CHF: 27.00,
    Currency.PLN: 5.85,
    Currency.RON: 5.05,
    Currency.SEK: 2.20,
    Currency.NOK: 2.10,
    Currency.DKK: 3.38,
    Currency.HUF: 0.0635,
}


class CurrencyRateBase(SQLModel):
    currency: Currency
    rate_to_czk: float


class CurrencyRate(CurrencyRateBase, table=True):
    id: int | None = Field(default=None, primary_key=True)
    currency: Currency = Field(unique=True)
    updated_at: datetime = Field(default_factory=lambda: datetime.now(UTC))


class CurrencyRateDaily(CurrencyRateBase, table=True):
    """Permanent cache of the rates valid on `rate_date`; a whole fixing is stored at once."""

    __table_args__: ClassVar[tuple[UniqueConstraint, ...]] = (
        UniqueConstraint("rate_date", "currency", name="uq_currencyratedaily_rate_date_currency"),
    )

    id: int | None = Field(default=None, primary_key=True)
    rate_date: date_type
    fetched_at: datetime = Field(default_factory=lambda: datetime.now(UTC))


class CurrencyRateRead(CurrencyRateBase):
    pass
