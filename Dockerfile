# Single source of the uv version; CI installs the same one.
FROM ghcr.io/astral-sh/uv:0.13.13 AS uv

# ---- frontend build ----
FROM node:24-slim AS frontend-build
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json frontend/.nvmrc ./
RUN --mount=type=cache,target=/root/.npm npm ci --prefer-offline --fetch-retries=5
COPY frontend/ ./
RUN npm run build

# ---- backend runtime ----
FROM python:3.14-slim AS backend
COPY --from=uv /uv /uvx /usr/local/bin/

# date.today() drives "Letos", "12 m" and reminder due dates; in UTC it lags
# Czech midnight by an hour or two. Without tzdata, TZ is silently ignored.
RUN apt-get update \
    && apt-get install -y --no-install-recommends tzdata \
    && rm -rf /var/lib/apt/lists/*
ENV TZ=Europe/Prague

WORKDIR /app/backend
# Use the image's Python; fail instead of downloading one if .python-version disagrees.
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never

COPY backend/pyproject.toml backend/uv.lock backend/.python-version ./
RUN --mount=type=cache,target=/root/.cache/uv uv sync --locked --no-install-project --no-dev

COPY backend/ ./
RUN --mount=type=cache,target=/root/.cache/uv uv sync --locked --no-dev

COPY --from=frontend-build /app/frontend/dist /app/frontend/dist

# `uv run` uses the environment built above as is; by default it would sync it
# on start, dev dependencies included.
ENV UV_NO_SYNC=1

ENV CARSTATS_FRONTEND_DIST_DIR=/app/frontend/dist \
    CARSTATS_DATABASE_URL=sqlite:////app/data/carstats.db \
    CARSTATS_UPLOADS_DIR=/app/data/uploads \
    PATH="/app/backend/.venv/bin:$PATH"

COPY docker/entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

EXPOSE 8000
ENTRYPOINT ["/entrypoint.sh"]
