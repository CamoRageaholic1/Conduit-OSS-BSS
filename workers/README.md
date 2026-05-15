# Conduit BSS — Python Temporal Workers

Temporal workflow workers for the Conduit OSS/BSS platform.

## Development

```bash
cd workers
python -m venv .venv
.venv/bin/pip install -r requirements.txt -r requirements-dev.txt
```

Run tests (requires a live Postgres at `DATABASE_URL`):

```bash
DATABASE_URL=postgresql://conduit:conduit@localhost:5432/conduit \
    .venv/bin/pytest tests/ -v
```

## Scheduling the SLA Janitor

`SlaJanitorWorkflow` is designed to run on a Temporal Schedule. Operators register the schedule once at deploy time; the worker does not auto-create it.

```bash
temporal schedule create \
  --schedule-id sla-janitor \
  --workflow-id sla-janitor-trigger \
  --workflow-type SlaJanitorWorkflow \
  --task-queue conduit-main \
  --interval 5m \
  --address localhost:7233
```

Each run scans for open tickets whose SLA deadlines are still in the future and starts a `SlaMonitorWorkflow` (id `sla-{ticket_id}`) for any that do not already have one running. Tickets opened via `POST /tickets` get their monitor started immediately by the API; tickets opened by other workflows (DunningWorkflow, ProvisioningWorkflow) are covered on the next janitor pass.
