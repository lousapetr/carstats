import subprocess
import sys

import pytest

from app.core.required import required


@pytest.mark.parametrize("value", [0, 0.0, "", 5])
def test_required_returns_any_value_but_none(value):
    assert required(value, "field") == value


def test_required_names_the_missing_field():
    with pytest.raises(RuntimeError, match="mileage_km"):
        required(None, "mileage_km")


def test_missing_id_is_refused_under_python_optimize():
    """Without its check the query would match every attachment not owned by a service entry."""
    code = """
from sqlmodel import Session
from app.maintenance.models import ServiceEntry
from app.maintenance.service import _attachments_for
from app.reminders import models
from sqlmodel import SQLModel, create_engine
engine = create_engine("sqlite://")
SQLModel.metadata.create_all(engine)
with Session(engine) as db:
    _attachments_for(db, ServiceEntry())
"""
    result = subprocess.run([sys.executable, "-O", "-c", code], capture_output=True, text=True)
    assert result.returncode != 0
    assert "RuntimeError: Missing id" in result.stderr
