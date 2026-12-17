import codecs
import csv
import io

import pytest


def test_export_fuel_csv(client):
    client.post(
        "/api/fuel-entries",
        json={"date": "2026-08-01", "mileage_km": 10000, "liters": 40, "price_per_liter": 1.5},
    )
    response = client.get("/api/export/fuel.csv")
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/csv")
    body = response.text
    assert "2026-08-01" in body
    assert "40" in body


def test_export_maintenance_csv(client):
    client.post(
        "/api/service-entries",
        json={"date": "2026-08-02", "mileage_km": 10200, "type": "oil_change", "cost": 80},
    )
    response = client.get("/api/export/maintenance.csv")
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/csv")
    assert "oil_change" in response.text


def test_export_fuel_csv_orders_same_day_fill_ups_by_mileage(client):
    for mileage_km in (10300, 10000):
        client.post(
            "/api/fuel-entries",
            json={
                "date": "2026-08-22",
                "mileage_km": mileage_km,
                "liters": 20,
                "price_per_liter": 1.5,
            },
        )
    body = client.get("/api/export/fuel.csv").text
    assert body.index("10000") < body.index("10300")


def _rows(response) -> list[list[str]]:
    return list(csv.reader(io.StringIO(response.content.decode("utf-8-sig"))))


@pytest.mark.parametrize("name", ["fuel", "maintenance"])
def test_export_starts_with_a_single_utf8_bom(client, name):
    content = client.get(f"/api/export/{name}.csv").content
    assert content.startswith(codecs.BOM_UTF8 + b"Datum,")
    assert content.count(codecs.BOM_UTF8) == 1


@pytest.mark.parametrize("text", ["=1+1", "+1", "-1", "@SUM(A1)", "\tx", "\rx"])
def test_export_escapes_formula_like_text(client, text):
    fuel = client.post(
        "/api/fuel-entries",
        json={
            "date": "2026-08-01",
            "mileage_km": 10000,
            "liters": 40,
            "price_per_liter": 1.5,
            "notes": text,
        },
    )
    service = client.post(
        "/api/service-entries",
        json={
            "date": "2026-08-02",
            "mileage_km": 10200,
            "type": "other",
            "description": text,
            "notes": text,
        },
    )
    assert fuel.is_success and service.is_success
    with_prefix = "'" + text
    fuel_csv = client.get("/api/export/fuel.csv").content.decode()
    service_csv = client.get("/api/export/maintenance.csv").content.decode()
    assert fuel_csv.count(with_prefix) == 1
    assert service_csv.count(with_prefix) == 2


def test_export_leaves_ordinary_text_unchanged(client):
    client.post(
        "/api/service-entries",
        json={
            "date": "2026-08-02",
            "mileage_km": 10200,
            "type": "other",
            "description": "Výměna filtru - přední",
            "notes": "a=b, c",
        },
    )
    row = _rows(client.get("/api/export/maintenance.csv"))[1]
    assert (row[3], row[7]) == ("Výměna filtru - přední", "a=b, c")


def test_export_fuel_csv_columns_for_a_foreign_currency_entry(client):
    entry = client.post(
        "/api/fuel-entries",
        json={
            "date": "2026-08-01",
            "mileage_km": 10000,
            "liters": 40,
            "price_per_liter": 1.5,
            "currency": "EUR",
            "notes": "Vídeň",
        },
    ).json()
    assert entry["exchange_rate"] > 1
    assert _rows(client.get("/api/export/fuel.csv")) == [
        [
            "Datum",
            "Najeto (km)",
            "Litry",
            "Cena/l",
            "Měna",
            "Celkem (měna)",
            "Celkem (Kč)",
            "Poznámka",
        ],
        [
            "2026-08-01",
            "10000",
            "40",
            "1.50",
            "EUR",
            "60.00",
            f"{60 * entry['exchange_rate']:.2f}",
            "Vídeň",
        ],
    ]


def test_export_maintenance_csv_columns_for_a_foreign_currency_entry(client):
    entry = client.post(
        "/api/service-entries",
        json={
            "date": "2026-08-02",
            "mileage_km": 10200,
            "type": "oil_change",
            "description": "Olej",
            "cost": 80,
            "currency": "EUR",
            "notes": "Vídeň",
        },
    ).json()
    assert entry["exchange_rate"] > 1
    assert _rows(client.get("/api/export/maintenance.csv")) == [
        ["Datum", "Najeto (km)", "Typ", "Popis", "Cena", "Měna", "Cena (Kč)", "Poznámka"],
        [
            "2026-08-02",
            "10200",
            "oil_change",
            "Olej",
            "80.00",
            "EUR",
            f"{80 * entry['exchange_rate']:.2f}",
            "Vídeň",
        ],
    ]
