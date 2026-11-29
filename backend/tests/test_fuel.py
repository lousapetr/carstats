import pytest


def test_create_fuel_entry_updates_car_mileage(client):
    response = client.post(
        "/api/fuel-entries",
        json={"date": "2026-08-01", "mileage_km": 10000, "liters": 40, "price_per_liter": 1.5},
    )
    assert response.status_code == 201
    body = response.json()
    assert body["price_total"] == 60.0
    assert body["price_per_liter_czk"] == 1.5
    assert body["price_total_czk"] == 60.0
    assert body["consumption_l_per_100km"] is None

    car = client.get("/api/car").json()
    assert car["current_mileage_km"] == 10000


def test_consumption_computed_from_previous_entry(client):
    client.post(
        "/api/fuel-entries",
        json={"date": "2026-08-01", "mileage_km": 10000, "liters": 40, "price_per_liter": 1.5},
    )
    second = client.post(
        "/api/fuel-entries",
        json={"date": "2026-08-05", "mileage_km": 10500, "liters": 35, "price_per_liter": 1.6},
    ).json()
    assert second["consumption_l_per_100km"] == 7.0


def test_list_fuel_entries_newest_first(client):
    client.post(
        "/api/fuel-entries",
        json={"date": "2026-08-01", "mileage_km": 10000, "liters": 40, "price_per_liter": 1.5},
    )
    client.post(
        "/api/fuel-entries",
        json={"date": "2026-08-05", "mileage_km": 10500, "liters": 35, "price_per_liter": 1.6},
    )
    entries = client.get("/api/fuel-entries").json()
    assert [e["mileage_km"] for e in entries] == [10500, 10000]


def test_delete_fuel_entry(client):
    created = client.post(
        "/api/fuel-entries",
        json={"date": "2026-08-01", "mileage_km": 10000, "liters": 40, "price_per_liter": 1.5},
    ).json()
    response = client.delete(f"/api/fuel-entries/{created['id']}")
    assert response.status_code == 204
    assert client.get("/api/fuel-entries").json() == []


def test_delete_missing_fuel_entry_404s(client):
    response = client.delete("/api/fuel-entries/999")
    assert response.status_code == 404


def test_delete_highest_mileage_entry_recalculates_car_mileage(client):
    client.post(
        "/api/fuel-entries",
        json={"date": "2026-08-01", "mileage_km": 10000, "liters": 40, "price_per_liter": 1.5},
    )
    second = client.post(
        "/api/fuel-entries",
        json={"date": "2026-08-05", "mileage_km": 10500, "liters": 35, "price_per_liter": 1.6},
    ).json()

    client.delete(f"/api/fuel-entries/{second['id']}")
    car = client.get("/api/car").json()
    assert car["current_mileage_km"] == 10000


def test_update_fuel_entry(client):
    created = client.post(
        "/api/fuel-entries",
        json={"date": "2026-08-01", "mileage_km": 10000, "liters": 40, "price_per_liter": 1.5},
    ).json()

    updated = client.put(
        f"/api/fuel-entries/{created['id']}",
        json={"date": "2026-08-01", "mileage_km": 10050, "liters": 42, "price_per_liter": 1.55},
    )
    assert updated.status_code == 200
    body = updated.json()
    assert body["mileage_km"] == 10050
    assert body["liters"] == 42
    assert body["price_per_liter"] == 1.55

    car = client.get("/api/car").json()
    assert car["current_mileage_km"] == 10050


def test_update_missing_fuel_entry_404s(client):
    response = client.put(
        "/api/fuel-entries/999",
        json={"date": "2026-08-01", "mileage_km": 10000, "liters": 40, "price_per_liter": 1.5},
    )
    assert response.status_code == 404


def test_create_fuel_entry_with_lower_mileage_than_history_is_rejected(client):
    client.post(
        "/api/fuel-entries",
        json={"date": "2026-08-05", "mileage_km": 10500, "liters": 35, "price_per_liter": 1.5},
    )
    response = client.post(
        "/api/fuel-entries",
        json={"date": "2026-08-10", "mileage_km": 10200, "liters": 30, "price_per_liter": 1.5},
    )
    assert response.status_code == 400
    assert response.json() == {
        "detail": "Stav tachometru (10200 km) je nižší než předchozí záznam (10500 km)"
    }


def test_create_fuel_entry_backfilling_earlier_date_is_allowed(client):
    client.post(
        "/api/fuel-entries",
        json={"date": "2026-08-05", "mileage_km": 10500, "liters": 35, "price_per_liter": 1.5},
    )
    response = client.post(
        "/api/fuel-entries",
        json={"date": "2026-08-01", "mileage_km": 10000, "liters": 40, "price_per_liter": 1.5},
    )
    assert response.status_code == 201


def test_partial_fill_has_no_consumption(client):
    client.post(
        "/api/fuel-entries",
        json={"date": "2026-08-01", "mileage_km": 10000, "liters": 40, "price_per_liter": 1.5},
    )
    partial = client.post(
        "/api/fuel-entries",
        json={
            "date": "2026-08-03",
            "mileage_km": 10300,
            "liters": 20,
            "price_per_liter": 1.5,
            "full_tank": False,
        },
    ).json()
    assert partial["full_tank"] is False
    assert partial["consumption_l_per_100km"] is None


def test_full_to_full_consumption_sums_liters_across_partial_fills(client):
    client.post(
        "/api/fuel-entries",
        json={"date": "2026-08-01", "mileage_km": 10000, "liters": 40, "price_per_liter": 1.5},
    )
    client.post(
        "/api/fuel-entries",
        json={
            "date": "2026-08-03",
            "mileage_km": 10300,
            "liters": 20,
            "price_per_liter": 1.5,
            "full_tank": False,
        },
    )
    next_full = client.post(
        "/api/fuel-entries",
        json={"date": "2026-08-05", "mileage_km": 10500, "liters": 15, "price_per_liter": 1.5},
    ).json()
    # (20 partial + 15 full) liters over the 500 km since the last full tank.
    assert next_full["consumption_l_per_100km"] == 7.0


def test_create_fuel_entry_with_eur_converts_to_czk(client):
    response = client.post(
        "/api/fuel-entries",
        json={
            "date": "2026-08-01",
            "mileage_km": 10000,
            "liters": 40,
            "price_per_liter": 1.5,
            "currency": "EUR",
        },
    )
    assert response.status_code == 201
    body = response.json()
    assert body["price_total"] == 60.0
    assert body["price_total_czk"] == 1500.0
    assert body["price_per_liter_czk"] == 37.5
    assert body["exchange_rate"] == 25.0


def test_schema_violation_is_rejected_and_stores_nothing(client):
    response = client.post(
        "/api/fuel-entries",
        json={"date": "2026-08-01", "mileage_km": "not a number", "liters": 40},
    )
    assert response.status_code == 422
    # FastAPI's 422 detail is a list of error objects, not a string — the
    # frontend flattens it (api/client.ts), so the shape matters.
    detail = response.json()["detail"]
    assert isinstance(detail, list)
    assert all("msg" in item for item in detail)
    assert client.get("/api/fuel-entries").json() == []


@pytest.mark.parametrize(
    "override",
    [
        {"liters": 0},
        {"liters": -5},
        {"price_per_liter": -1},
        {"mileage_km": -1},
        {"notes": "x" * 1001},
    ],
)
def test_create_fuel_entry_rejects_out_of_range_values(client, override):
    payload = {"date": "2026-08-01", "mileage_km": 10000, "liters": 40, "price_per_liter": 1.5}
    response = client.post("/api/fuel-entries", json=payload | override)
    assert response.status_code == 422
    assert client.get("/api/fuel-entries").json() == []


def test_same_day_fill_ups_are_ordered_by_mileage(client):
    # Logged out of order on purpose: the later fill-up of the day first.
    for mileage_km in (10300, 10000, 10100):
        response = client.post(
            "/api/fuel-entries",
            json={
                "date": "2026-08-22",
                "mileage_km": mileage_km,
                "liters": 20,
                "price_per_liter": 1.5,
            },
        )
        assert response.status_code == 201, response.text

    entries = client.get("/api/fuel-entries").json()
    assert [e["mileage_km"] for e in entries] == [10300, 10100, 10000]


FUEL = {"date": "2026-08-01", "mileage_km": 10000, "liters": 40, "price_per_liter": 1.5}


def test_duplicate_fuel_entry_is_rejected(client):
    client.post("/api/fuel-entries", json=FUEL)
    response = client.post("/api/fuel-entries", json=FUEL)
    assert response.status_code == 409
    assert "už je zapsané" in response.json()["detail"]
    assert len(client.get("/api/fuel-entries").json()) == 1


def test_fuel_entry_same_date_different_km_is_not_duplicate(client):
    client.post("/api/fuel-entries", json=FUEL)
    response = client.post("/api/fuel-entries", json={**FUEL, "mileage_km": 10100})
    assert response.status_code == 201


def test_duplicate_fuel_entry_saved_with_force(client):
    client.post("/api/fuel-entries", json=FUEL)
    response = client.post("/api/fuel-entries?force=true", json=FUEL)
    assert response.status_code == 201
    assert len(client.get("/api/fuel-entries").json()) == 2


def test_update_fuel_entry_ignores_itself(client):
    entry = client.post("/api/fuel-entries", json=FUEL).json()
    response = client.put(f"/api/fuel-entries/{entry['id']}", json={**FUEL, "liters": 41})
    assert response.status_code == 200


def test_update_fuel_entry_onto_another_is_duplicate(client):
    client.post("/api/fuel-entries", json=FUEL)
    other = client.post("/api/fuel-entries", json={**FUEL, "mileage_km": 10100}).json()
    url = f"/api/fuel-entries/{other['id']}"
    assert client.put(url, json=FUEL).status_code == 409
    assert client.put(f"{url}?force=true", json=FUEL).status_code == 200
