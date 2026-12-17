from fastapi import APIRouter, Response

from app.core.database import DbSession
from app.core.security import CurrentUser
from app.export import service

router = APIRouter(prefix="/export", tags=["export"])


def _csv_response(content: str, filename: str) -> Response:
    return Response(
        content,
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/fuel.csv")
def export_fuel_csv(user: CurrentUser, db: DbSession) -> Response:
    return _csv_response(service.fuel_csv(db), "tankovani.csv")


@router.get("/maintenance.csv")
def export_maintenance_csv(user: CurrentUser, db: DbSession) -> Response:
    return _csv_response(service.maintenance_csv(db), "servis.csv")
