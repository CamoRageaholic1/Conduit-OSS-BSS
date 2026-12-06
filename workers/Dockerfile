# Conduit BSS workers (Temporal worker process).
# Built from REPO ROOT so the build context can reach db/migrations if a
# future entrypoint wants to apply them inline. For now the migrations
# are applied out-of-band.
#
# Build with:  docker build -t conduit-worker -f workers/Dockerfile .
# Run with:    docker run --rm -e DATABASE_URL=... -e TEMPORAL_ADDRESS=... \
#                -e STRIPE_SECRET_KEY=... conduit-worker

FROM python:3.15-slim

# Run as non-root.
RUN useradd --create-home --shell /bin/bash conduit
USER conduit
WORKDIR /home/conduit/app

# Copy requirements first for layer caching -- this layer only invalidates
# when requirements.txt changes, not when source changes.
COPY --chown=conduit:conduit workers/requirements.txt .
RUN pip install --no-cache-dir --user -r requirements.txt

# Now the worker source.
COPY --chown=conduit:conduit workers/src src

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PATH=/home/conduit/.local/bin:$PATH

# No HTTP listener -- worker connects out to Temporal. Healthcheck via a
# Python one-liner that verifies the worker process can import its
# entrypoint module without crashing.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD python -c "import importlib; importlib.import_module('src.worker')" || exit 1

CMD ["python", "-m", "src.worker"]
