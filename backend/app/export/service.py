import csv
import io

from sqlmodel import Session, col, select

from app.fuel.models import FuelEntry
from app.maintenance.models import ServiceEntry

UTF8_BOM = "\ufeff"
FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")


def _text(value: str | None) -> str:
    """Free text as a cell; a leading apostrophe keeps spreadsheets from running it as a formula."""
    text = value or ""
    return f"'{text}" if text.startswith(FORMULA_PREFIXES) else text


def _to_csv(header: list[str], rows: list[list[str]]) -> str:
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(header)
    writer.writerows(rows)
    # Spreadsheets need the BOM to recognise UTF-8.
    return UTF8_BOM + buffer.getvalue()


def _fuel_row(e: FuelEntry) -> list[str]:
    # Only complete entries are exported; a missing field is a bug, not a row to skip.
    assert e.date is not None and e.mileage_km is not None
    assert e.liters is not None and e.price_per_liter is not None
    total = e.liters * e.price_per_liter
    return [
        str(e.date),
        f"{e.mileage_km:g}",
        f"{e.liters:g}",
        f"{e.price_per_liter:.2f}",
        e.currency.value,
        f"{total:.2f}",
        f"{total * e.exchange_rate:.2f}",
        _text(e.notes),
    ]


def _service_row(e: ServiceEntry) -> list[str]:
    assert e.date is not None and e.mileage_km is not None
    return [
        str(e.date),
        f"{e.mileage_km:g}",
        e.type.value,
        _text(e.description),
        f"{e.cost:.2f}" if e.cost is not None else "",
        e.currency.value,
        f"{e.cost * e.exchange_rate:.2f}" if e.cost is not None else "",
        _text(e.notes),
    ]


def fuel_csv(db: Session) -> str:
    entries = db.exec(
        select(FuelEntry)
        .where(col(FuelEntry.is_draft).is_(False))
        .order_by(col(FuelEntry.mileage_km), col(FuelEntry.id))
    ).all()
    rows = [_fuel_row(e) for e in entries]
    header = [
        "Datum",
        "Najeto (km)",
        "Litry",
        "Cena/l",
        "Měna",
        "Celkem (měna)",
        "Celkem (Kč)",
        "Poznámka",
    ]
    return _to_csv(header, rows)


def maintenance_csv(db: Session) -> str:
    entries = db.exec(
        select(ServiceEntry)
        .where(col(ServiceEntry.is_draft).is_(False))
        .order_by(col(ServiceEntry.mileage_km), col(ServiceEntry.id))
    ).all()
    rows = [_service_row(e) for e in entries]
    header = ["Datum", "Najeto (km)", "Typ", "Popis", "Cena", "Měna", "Cena (Kč)", "Poznámka"]
    return _to_csv(header, rows)
