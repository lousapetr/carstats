from datetime import date as date_type

from sqlmodel import Session, col, func, select

from app.car.models import CarProfile
from app.core.errors import UserInputError


def get_or_create_profile(db: Session) -> CarProfile:
    profile = db.exec(select(CarProfile)).first()
    if profile is None:
        profile = CarProfile()
        db.add(profile)
        db.commit()
        db.refresh(profile)
    return profile


def recalculate_current_mileage(db: Session) -> None:
    """Recompute CarProfile.current_mileage_km as the max across all complete
    (non-draft) fuel/service entries, so edits and deletes of the highest-mileage entry stay correct
    (a plain monotonic "bump" would leave stale data behind).
    """
    from app.fuel.models import FuelEntry
    from app.maintenance.models import ServiceEntry

    fuel_max = db.exec(
        select(func.max(FuelEntry.mileage_km)).where(col(FuelEntry.is_draft).is_(False))
    ).first()
    service_max = db.exec(
        select(func.max(ServiceEntry.mileage_km)).where(col(ServiceEntry.is_draft).is_(False))
    ).first()
    candidates = [m for m in (fuel_max, service_max) if m is not None]

    profile = get_or_create_profile(db)
    profile.current_mileage_km = max(candidates) if candidates else 0
    db.add(profile)
    db.commit()


def validate_mileage_consistency(
    db: Session,
    entry_date: date_type,
    mileage_km: float,
    *,
    exclude_fuel_id: int | None = None,
    exclude_service_id: int | None = None,
) -> None:
    """Typo protection: a new/edited entry's mileage must sit between the
    neighboring entries by date (across both fuel and service history),
    while still allowing historical backfill out of upload order.
    """
    from app.fuel.models import FuelEntry
    from app.maintenance.models import ServiceEntry

    fuel_entries = db.exec(select(FuelEntry).where(col(FuelEntry.is_draft).is_(False))).all()
    service_entries = db.exec(
        select(ServiceEntry).where(col(ServiceEntry.is_draft).is_(False))
    ).all()

    points = [
        (e.date, e.mileage_km)
        for e in fuel_entries
        if e.id != exclude_fuel_id and e.date is not None and e.mileage_km is not None
    ] + [
        (e.date, e.mileage_km)
        for e in service_entries
        if e.id != exclude_service_id and e.date is not None and e.mileage_km is not None
    ]

    before = [m for d, m in points if d < entry_date]
    after = [m for d, m in points if d > entry_date]

    if before and mileage_km < max(before):
        raise UserInputError(
            f"Stav tachometru ({mileage_km:g} km) je nižší než předchozí záznam "
            + f"({max(before):g} km)"
        )
    if after and mileage_km > min(after):
        raise UserInputError(
            f"Stav tachometru ({mileage_km:g} km) je vyšší než pozdější záznam ({min(after):g} km)"
        )
