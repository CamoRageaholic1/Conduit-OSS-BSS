#!/usr/bin/env bash
# bootstrap-dev-al2023.sh
# Bring a fresh Amazon Linux 2023 box up to a working Conduit BSS dev box.
# Installs natively (no Docker):
#   - PostgreSQL 16 + PostGIS 3.4 (from PGDG repo)
#   - Node.js 22 (NodeSource)
#   - Python 3.12 (dnf)
#   - Temporal CLI (single binary, runs dev server)
#   - GitHub CLI
#   - Stripe CLI
#   - Claude Code (npm global)
# Plus creates the conduit + temporal databases.
#
# Idempotent: safe to re-run after a partial failure.
# Run as root or via sudo:
#   sudo bash scripts/bootstrap-dev-al2023.sh

set -euo pipefail

# ── helpers ────────────────────────────────────────────────────────────
log()  { printf '\033[1;32m[bootstrap]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[bootstrap]\033[0m %s\n' "$*"; }
fail() { printf '\033[1;31m[bootstrap]\033[0m %s\n' "$*" >&2; exit 1; }

# ── preflight ──────────────────────────────────────────────────────────
[ "$EUID" -eq 0 ] || fail "Run as root: sudo bash $0"

if ! grep -q "Amazon Linux 2023" /etc/os-release 2>/dev/null; then
    warn "This script targets Amazon Linux 2023."
    warn "Detected: $(. /etc/os-release && echo "$PRETTY_NAME")"
    warn "Continuing anyway -- YMMV."
fi

# The user whose home gets repos + per-user tools. Defaults to the
# sudoing user, or ec2-user on a fresh AL2023 AMI.
TARGET_USER="${SUDO_USER:-ec2-user}"
TARGET_HOME=$(eval echo "~$TARGET_USER")
log "Target user: $TARGET_USER (home: $TARGET_HOME)"

# ── system update ──────────────────────────────────────────────────────
log "Updating dnf metadata + base packages..."
dnf update -y

log "Installing base toolchain..."
dnf install -y \
    git curl wget tar unzip ca-certificates \
    gcc gcc-c++ make \
    openssl-devel libffi-devel zlib-devel bzip2-devel readline-devel sqlite-devel \
    htop tmux vim-enhanced jq dnf-plugins-core

# ── PostgreSQL 16 + PostGIS (PGDG repo) ────────────────────────────────
# AL2023 ships postgresql15 in default repos. We want 16 to match the
# docker-compose stack and the production target. PGDG's RHEL 9 packages
# work on AL2023 since AL2023 is RHEL 9 ABI-compatible.
log "Installing PostgreSQL 16 + PostGIS 3.4..."
dnf module disable -y postgresql 2>/dev/null || true
dnf install -y \
    https://download.postgresql.org/pub/repos/yum/reporpms/EL-9-x86_64/pgdg-redhat-repo-latest.noarch.rpm
dnf install -y postgresql16 postgresql16-server postgresql16-contrib postgis34_16

# Initialize the cluster only if it hasn't been already.
if [ ! -d /var/lib/pgsql/16/data/base ]; then
    log "Initializing Postgres 16 cluster..."
    /usr/pgsql-16/bin/postgresql-16-setup initdb
fi

# Trust local connections so dev work doesn't need passwords every command.
# Production will obviously want scram-sha-256; this is dev-box-only.
PG_HBA=/var/lib/pgsql/16/data/pg_hba.conf
if ! grep -q "# Conduit dev: local trust" "$PG_HBA"; then
    log "Configuring pg_hba.conf for local trust (DEV ONLY)..."
    cat <<'EOF' >> "$PG_HBA"

# Conduit dev: local trust (DEV ONLY -- tighten before any non-localhost exposure)
local   all   all                trust
host    all   all   127.0.0.1/32 trust
host    all   all   ::1/128      trust
EOF
fi

systemctl enable --now postgresql-16

# Create conduit + temporal databases + the conduit role. Idempotent via
# DO blocks because CREATE ROLE/DATABASE don't support IF NOT EXISTS.
log "Creating databases + role..."
sudo -u postgres psql <<'EOF'
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'conduit') THEN
        CREATE ROLE conduit WITH LOGIN PASSWORD 'conduit' CREATEDB;
    END IF;
END
$$;
EOF
sudo -u postgres psql -tc "SELECT 1 FROM pg_database WHERE datname='conduit'" \
    | grep -q 1 || sudo -u postgres createdb -O conduit conduit
sudo -u postgres psql -tc "SELECT 1 FROM pg_database WHERE datname='temporal'" \
    | grep -q 1 || sudo -u postgres createdb -O conduit temporal

# Enable the extensions Conduit's migration 001 expects.
sudo -u postgres psql -d conduit -c 'CREATE EXTENSION IF NOT EXISTS "uuid-ossp";'
sudo -u postgres psql -d conduit -c 'CREATE EXTENSION IF NOT EXISTS postgis;'

log "Postgres ready: postgresql://conduit:conduit@localhost:5432/conduit"

# ── Node.js 22 (NodeSource) ────────────────────────────────────────────
log "Installing Node.js 22..."
if ! command -v node >/dev/null 2>&1 || ! node --version | grep -q "^v22"; then
    curl -fsSL https://rpm.nodesource.com/setup_22.x | bash -
    dnf install -y nodejs
fi
log "  node $(node --version)  npm $(npm --version)"

# ── Python 3.12 ────────────────────────────────────────────────────────
log "Installing Python 3.12..."
dnf install -y python3.12 python3.12-devel python3.12-pip
log "  $(python3.12 --version)"

# ── Temporal CLI ───────────────────────────────────────────────────────
# Single binary. Includes `temporal server start-dev` -- in-memory or
# SQLite-backed dev server. Sufficient for everything we're doing
# pre-prod. Production will run Temporal on its own infra; not our
# concern at this stage.
log "Installing Temporal CLI..."
if ! command -v temporal >/dev/null 2>&1; then
    # Install into the target user's home to match upstream defaults,
    # then symlink into /usr/local/bin so it's on every shell's PATH.
    sudo -u "$TARGET_USER" bash -c 'curl -sSf https://temporal.download/cli.sh | sh'
    if [ -x "$TARGET_HOME/.temporalio/bin/temporal" ]; then
        ln -sf "$TARGET_HOME/.temporalio/bin/temporal" /usr/local/bin/temporal
    fi
fi
log "  temporal $(temporal --version 2>&1 | awk '{print $NF}')"

# ── GitHub CLI ─────────────────────────────────────────────────────────
log "Installing GitHub CLI..."
if ! command -v gh >/dev/null 2>&1; then
    dnf config-manager --add-repo https://cli.github.com/packages/rpm/gh-cli.repo
    dnf install -y gh
fi
log "  $(gh --version | head -1)"

# ── Stripe CLI ─────────────────────────────────────────────────────────
# Needed for `stripe listen` (forwards real test-mode webhooks to the
# local API) and `stripe trigger payment_intent.payment_failed` etc.
log "Installing Stripe CLI..."
if ! command -v stripe >/dev/null 2>&1; then
    rpm --import https://packages.stripe.dev/api/security/keypair/stripe-cli-gpg/public 2>/dev/null || true
    cat > /etc/yum.repos.d/stripe.repo <<'EOF'
[stripe]
name=stripe
baseurl=https://packages.stripe.dev/stripe-cli-rpm-local/
enabled=1
gpgcheck=0
EOF
    dnf install -y stripe
fi
log "  $(stripe --version 2>&1 | head -1)"

# ── Claude Code ────────────────────────────────────────────────────────
log "Installing Claude Code..."
npm install -g @anthropic-ai/claude-code
log "  $(claude --version 2>&1 | head -1 || echo 'installed')"

# ── Ownership cleanup ──────────────────────────────────────────────────
# A few things above ran as root and dropped files in the target user's
# home (Temporal's installer especially). Hand them back.
chown -R "$TARGET_USER:$TARGET_USER" "$TARGET_HOME"

# ── Summary + next steps ───────────────────────────────────────────────
cat <<EOF

═══════════════════════════════════════════════════════════════════════
Bootstrap complete. Versions installed:

  node       $(node --version)
  npm        $(npm --version)
  python3.12 $(python3.12 --version | awk '{print $2}')
  postgres   $(psql --version | awk '{print $3}')   (running on :5432)
  temporal   $(temporal --version 2>&1 | awk '{print $NF}')
  gh         $(gh --version | head -1 | awk '{print $3}')
  stripe     $(stripe --version 2>&1 | head -1 | awk '{print $2}')

Next steps (run as $TARGET_USER, NOT root):

  # 1. Auth to GitHub
  gh auth login -h github.com    # HTTPS, paste token or browser flow

  # 2. Auth Claude Code (will prompt for your Anthropic credentials)
  claude

  # 3. Clone the repo
  cd ~
  gh repo clone CamoRageaholic1/Conduit-OSS-BSS
  cd Conduit-OSS-BSS

  # 4. Install JS + Python deps
  npm ci
  python3.12 -m venv workers/.venv
  workers/.venv/bin/pip install -r workers/requirements.txt

  # 5. Apply migrations
  for m in db/migrations/*.sql; do
      psql -U conduit -d conduit -f "\$m"
  done

  # 6. Start the stack (three terminals, or tmux):
  #    a) Temporal dev server
  temporal server start-dev --db-filename /tmp/temporal.db

  #    b) Worker
  cd workers
  DATABASE_URL=postgresql://conduit:conduit@localhost:5432/conduit \\
      TEMPORAL_ADDRESS=localhost:7233 \\
      .venv/bin/python -m src.worker

  #    c) API
  cd ~/Conduit-OSS-BSS
  DATABASE_URL=postgresql://conduit:conduit@localhost:5432/conduit \\
      TEMPORAL_ADDRESS=localhost:7233 \\
      STRIPE_SECRET_KEY=sk_test_... \\
      STRIPE_WEBHOOK_SECRET=whsec_... \\
      npm run dev --workspace=api

  # 7. (optional) Stripe webhook forwarding in a fourth terminal:
  stripe login
  stripe listen --forward-to localhost:3001/webhooks/stripe

═══════════════════════════════════════════════════════════════════════
EOF
