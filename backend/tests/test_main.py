import os

import pytest
from fastapi.testclient import TestClient

from app.core.config import settings


def test_unknown_api_path_404s_with_json(client):
    response = client.get("/api/does-not-exist")
    assert response.status_code == 404
    assert response.json()["detail"].lower() == "not found"


def test_internal_value_error_is_a_500_not_a_400(client, monkeypatch):
    def broken(*_args, **_kwargs):
        raise ValueError("internal detail")

    monkeypatch.setattr("app.fuel.service.create_entry", broken)
    raw = TestClient(client.app, raise_server_exceptions=False)
    response = raw.post(
        "/api/fuel-entries",
        json={"date": "2026-08-01", "mileage_km": 10000, "liters": 40, "price_per_liter": 1.5},
    )
    assert response.status_code == 500
    assert "internal detail" not in response.text


def test_unknown_auth_path_404s(client):
    assert client.get("/auth/does-not-exist").status_code == 404


def test_client_side_route_falls_back_to_the_spa(client):
    """Only meaningful once the frontend has been built; without a dist dir
    the catch-all is not registered and FastAPI 404s instead.
    """
    response = client.get("/fuel")
    assert response.status_code in (200, 404)
    if response.status_code == 200:
        assert "<!doctype html" in response.text.lower()


def _dist_dir():
    """The catch-all and the /assets mount only exist when the frontend has
    been built, so the cache-header tests skip on a backend-only checkout.
    """
    if not os.path.isdir(settings.frontend_dist_dir):
        pytest.skip("frontend not built")
    return os.path.abspath(settings.frontend_dist_dir)


def test_hashed_assets_are_cached_forever(client):
    assets = os.path.join(_dist_dir(), "assets")
    name = next(f for f in sorted(os.listdir(assets)) if f.endswith((".js", ".css")))

    response = client.get(f"/assets/{name}")
    assert response.status_code == 200
    assert response.headers["cache-control"] == "public, max-age=31536000, immutable"


def test_dist_root_files_are_revalidated(client):
    """sw.js keeps its name across builds, so a cached copy that isn't
    revalidated keeps serving the previous deploy's precache.
    """
    _dist_dir()
    response = client.get("/sw.js")
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-cache"


def test_spa_fallback_is_revalidated(client):
    _dist_dir()
    response = client.get("/fuel")
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-cache"


def test_every_response_forbids_content_sniffing(client):
    for path in ("/api/car", "/api/does-not-exist"):
        assert client.get(path).headers["x-content-type-options"] == "nosniff"


def test_spa_only_runs_its_own_scripts(client):
    _dist_dir()
    for path in ("/", "/fuel", "/index.html"):
        policy = client.get(path).headers["content-security-policy"]
        assert "default-src 'self'" in policy
        assert "script-src" not in policy
        assert "frame-ancestors 'none'" in policy
