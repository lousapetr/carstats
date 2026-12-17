from datetime import date as date_type

from fastapi import APIRouter

from app.core.database import DbSession
from app.core.security import CurrentUser
from app.currency import service
from app.currency.models import CurrencyRateRead

router = APIRouter(prefix="/currency-rates", tags=["currency"])


@router.get("", response_model=list[CurrencyRateRead])
def list_currency_rates(
    user: CurrentUser, db: DbSession, date: date_type | None = None
) -> list[CurrencyRateRead]:
    """Current rates, or with `date` the ones an entry of that date would be saved with."""
    if date is not None:
        return service.list_rates_for_date(db, date)
    return [CurrencyRateRead.model_validate(row) for row in service.list_rates(db)]
