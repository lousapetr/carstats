"""Reset every dated foreign-currency entry's exchange rate to the ČNB fixing of its date.

    uv run python -m app.currency.recalculate_rates            # only list the changes
    uv run python -m app.currency.recalculate_rates --apply    # save them

Entries whose fixing cannot be fetched are left alone and reported; re-run to retry them.
"""

import sys

from sqlmodel import Session, col, select

# Imported for table registration: serviceentry is referenced by the other tables.
from app.attachments import models as _attachments_models  # noqa: F401  # pyright: ignore[reportUnusedImport]
from app.core.database import engine
from app.core.required import required
from app.currency.models import Currency
from app.currency.service import get_fixing_rates
from app.fuel.models import FuelEntry
from app.maintenance.models import ServiceEntry
from app.reminders import models as _reminders_models  # noqa: F401  # pyright: ignore[reportUnusedImport]


def recalculate(db: Session, *, apply: bool) -> tuple[int, int]:
    """Returns (entries whose rate differs, entries skipped for want of a fixing)."""
    changed = skipped = 0
    for model in (FuelEntry, ServiceEntry):
        entries = db.exec(
            select(model)
            .where(col(model.currency) != Currency.CZK, col(model.date).is_not(None))
            .order_by(col(model.date), col(model.id))
        ).all()
        for entry in entries:
            entry_date = required(entry.date, "date")
            label = f"{model.__name__} {entry.id} ({entry_date}, {entry.currency})"
            rate = get_fixing_rates(db, entry_date).get(entry.currency)
            if rate is None:
                skipped += 1
                print(f"{label}: no fixing available, skipped")
            elif rate != entry.exchange_rate:
                changed += 1
                print(f"{label}: {entry.exchange_rate:g} -> {rate:g}")
                if apply:
                    entry.exchange_rate = rate
                    db.add(entry)
                    db.commit()
    return changed, skipped


def main() -> int:
    apply = "--apply" in sys.argv[1:]
    with Session(engine) as db:
        changed, skipped = recalculate(db, apply=apply)
    print(f"{changed} {'updated' if apply else 'to update (run with --apply)'}, {skipped} skipped")
    return 1 if skipped else 0


if __name__ == "__main__":
    sys.exit(main())
