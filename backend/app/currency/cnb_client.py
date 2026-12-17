from dataclasses import dataclass
from datetime import date, datetime

import httpx2

from app.currency.models import Currency

CNB_DAILY_RATES_URL = (
    "https://www.cnb.cz/en/financial-markets/foreign-exchange-market/"
    "central-bank-exchange-rate-fixing/central-bank-exchange-rate-fixing/daily.txt"
)


@dataclass(frozen=True)
class Fixing:
    # The day ČNB published it, which may precede the day asked for.
    date: date
    rates: dict[Currency, float]


def fetch_daily_text(day: date | None = None) -> str:
    """The fixing valid on `day` (the latest one by default). For a weekend, a holiday or a
    day not fixed yet, ČNB answers with the last fixing before it."""
    params = {"date": f"{day:%d.%m.%Y}"} if day is not None else None
    response = httpx2.get(CNB_DAILY_RATES_URL, params=params, timeout=10.0)
    _ = response.raise_for_status()
    return response.text


def parse_rates(text: str) -> dict[Currency, float]:
    """Parse ČNB's daily fixing text into {currency: rate_to_czk per 1 unit}.

    Format is two header lines (date + column names) followed by one row
    per currency: Country|Currency|Amount|Code|Rate. Amount matters — some
    currencies (e.g. HUF) are quoted per 100 units, not per 1.

    A row we cannot make sense of is skipped rather than fatal, so one
    malformed line costs that one currency instead of the whole fixing.
    """
    rates: dict[Currency, float] = {}
    lines = text.strip().splitlines()[2:]
    for line in lines:
        try:
            _country, _name, amount, code, rate = line.split("|")
            currency = Currency(code)
            units = float(amount)
            value = float(rate)
        except ValueError:
            continue
        if units == 0:
            continue
        rates[currency] = value / units
    return rates


def parse_fixing(text: str) -> Fixing:
    """Raises ValueError when the header ("05 Sep 2025 #173") carries no date."""
    header = text.strip().partition("\n")[0]
    fixing_date = datetime.strptime(header.partition("#")[0].strip(), "%d %b %Y").date()
    return Fixing(date=fixing_date, rates=parse_rates(text))
