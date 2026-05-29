#!/usr/bin/env bash
# bootstrap-dev-fedora.sh
# Bring a fresh Fedora 43 server up to a working Conduit BSS dev box.
# Installs natively (no Docker):
#   - PostgreSQL 16 + PostGIS 3.6 (Fedora's own repos)
#   - Node.js 22 (Fedora repos)
#   - Python 3.12 (Fedora repos)
#   - Temporal CLI (single binary)
#   - GitHub CLI (Fedora repos)
#   - Stripe CLI (packages.stripe.dev rpm repo)
#   - Claude Code (npm global)
# Plus creates the conduit + temporal databases with uuid-ossp + postgis.
#
# Idempotent: safe to re-run.
# Run as root or via sudo:
#   sudo bash scripts/bootstrap-dev-fedora.sh
#
# For Amazon Linux 2023 instead, use bootstrap-dev-al2023.sh.

set -euo pipefail

log()  { printf '\033[1;32m[bootstrap]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[bootstrap]\033[0m %s\n' "$*"; }
fail() { printf '\033[1;31m[bootstrap]\033[0m %s\n' "$*" >&2; exit 1; }

[ "$EUID" -eq 0 ] || fail "Run as root: sudo bash $0"

if ! grep -q "Fedora" /etc/os-release 2>/dev/null; then
    warn "This script targets Fedora. Detected: $(. /etc/os-release && echo "$PRETTY_NAME")"
    warn "Continuing anyway -- YMMV."
fi

TARGET_USER="${SUDO_USER:-root}"
TARGET_HOME=$(eval echo "~$TARGET_USER")
log "Target user: $TARGET_USER (home: $TARGET_HOME)"

# ── system update ──────────────────────────────────────────────────────
log "Updating dnf metadata..."
dnf -y update

log "Installing base toolchain..."
dnf install -y \
    git curl wget tar unzip ca-certificates \
    gcc gcc-c++ make \
    openssl-devel libffi-devel zlib-devel bzip2-devel readline-devel sqlite-devel \
    htop tmux vim-enhanced jq

# ── PostgreSQL 16 + PostGIS (via PGDG) ─────────────────────────────────
# Fedora 43 DOES ship postgresql16-server + postgis in its default repos,
# but its postgis package is built against the unversioned postgresql
# (currently 18), so "CREATE EXTENSION postgis;" against the 16 cluster
# fails with "PostGIS built for PostgreSQL 18.0 cannot be loaded in 16."
# The PGDG repo ships postgis34_16 (built for 16 specifically), so we use
# that. Same approach as the AL2023 script.
log "Installing PostgreSQL 16 + PostGIS via PGDG..."
dnf install -y https://download.postgresql.org/pub/repos/yum/reporpms/F-43-x86_64/pgdg-fedora-repo-latest.noarch.rpm
dnf install -y postgresql16 postgresql16-server postgresql16-contrib postgis34_16

# Initialize the cluster only if it hasn't been already. PGDG packaging
# uses /usr/pgsql-16/bin/postgresql-16-setup and /var/lib/pgsql/16/data.
if [ ! -d /var/lib/pgsql/16/data/base ]; then
    log "Initializing Postgres 16 cluster..."
    /usr/pgsql-16/bin/postgresql-16-setup initdb
fi

# Trust local connections for dev convenience (DEV ONLY).
# IMPORTANT: pg_hba.conf is evaluated TOP-TO-BOTTOM and the first match wins.
# Appending trust rules to the bottom doesn't work because the default
# "local all all peer" line at the top matches first. We rewrite that line
# in-place AND append the host rules (which don't conflict with anything
# higher up).
PG_HBA=/var/lib/pgsql/16/data/pg_hba.conf
if ! grep -q "# Conduit dev: local trust" "$PG_HBA"; then
    log "Configuring pg_hba.conf for local trust (DEV ONLY)..."
    # Replace the default 'local all all peer' line with trust.
    sed -i 's/^local\s\+all\s\+all\s\+peer$/local   all   all                                     trust/' "$PG_HBA"
    # Append host-side rules (these don't shadow anything important).
    cat >> "$PG_HBA" <<'EOF'

# Conduit dev: local trust (DEV ONLY -- tighten before any non-localhost exposure)
host    all   all   127.0.0.1/32 trust
host    all   all   ::1/128      trust
EOF
fi

systemctl enable --now postgresql-16

# Create role + databases + extensions (idempotent).
log "Creating databases + role..."
sudo -u postgres psql <<'SQL'
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'conduit') THEN
        CREATE ROLE conduit WITH LOGIN PASSWORD 'conduit' CREATEDB;
    END IF;
END
$$;
SQL
sudo -u postgres psql -tc "SELECT 1 FROM pg_database WHERE datname='conduit'" \
    | grep -q 1 || sudo -u postgres createdb -O conduit conduit
sudo -u postgres psql -tc "SELECT 1 FROM pg_database WHERE datname='temporal'" \
    | grep -q 1 || sudo -u postgres createdb -O conduit temporal
sudo -u postgres psql -d conduit -c 'CREATE EXTENSION IF NOT EXISTS "uuid-ossp";'
sudo -u postgres psql -d conduit -c 'CREATE EXTENSION IF NOT EXISTS postgis;'

log "Postgres ready: postgresql://conduit:conduit@localhost:5432/conduit"

# ── Node.js 22 ─────────────────────────────────────────────────────────
log "Installing Node.js 22..."
dnf install -y nodejs npm
log "  node $(node --version)  npm $(npm --version)"

# ── Python 3.12 ────────────────────────────────────────────────────────
log "Installing Python 3.12..."
dnf install -y python3.12 python3.12-devel
log "  $(python3.12 --version)"

# ── Temporal CLI ───────────────────────────────────────────────────────
# Single binary, drops into ~/.temporalio/bin. We then symlink so every
# shell finds it on PATH.
log "Installing Temporal CLI..."
if ! command -v temporal >/dev/null 2>&1; then
    sudo -u "$TARGET_USER" bash -c 'curl -sSf https://temporal.download/cli.sh | sh'
    if [ -x "$TARGET_HOME/.temporalio/bin/temporal" ]; then
        ln -sf "$TARGET_HOME/.temporalio/bin/temporal" /usr/local/bin/temporal
    fi
fi
log "  temporal $(temporal --version 2>&1 | awk '{print $NF}')"

# ── GitHub CLI ─────────────────────────────────────────────────────────
log "Installing GitHub CLI..."
dnf install -y gh
log "  $(gh --version | head -1)"

# ── Stripe CLI ─────────────────────────────────────────────────────────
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
log "  claude installed"

# ── Ownership cleanup ──────────────────────────────────────────────────
chown -R "$TARGET_USER:$TARGET_USER" "$TARGET_HOME"

cat <<EOF

═══════════════════════════════════════════════════════════════════════
Bootstrap complete. Versions installed:

  node       $(node --version)
  npm        $(npm --version)
  python3.12 $(python3.12 --version | awk '{print $2}')
  postgres   $(/usr/bin/psql --version | awk '{print $3}')   (running on :5432)
  postgis    $(sudo -u postgres psql -d conduit -tAc "SELECT extversion FROM pg_extension WHERE extname='postgis';" 2>/dev/null || echo "(not loaded)")
  temporal   $(temporal --version 2>&1 | awk '{print $NF}')
  gh         $(gh --version | head -1 | awk '{print $3}')
  stripe     $(stripe --version 2>&1 | head -1 | awk '{print $2}')

Next steps (run as $TARGET_USER):

  # 1. Auth to GitHub
  gh auth login -h github.com

  # 2. Clone the repo
  cd ~
  gh repo clone CamoRageaholic1/Conduit-OSS-BSS
  cd Conduit-OSS-BSS

  # 3. Install JS + Python deps
  npm ci
  python3.12 -m venv workers/.venv
  workers/.venv/bin/pip install -r workers/requirements.txt

  # 4. Apply DB migrations (one shot)
  for m in db/migrations/*.sql; do
      psql -U conduit -d conduit -f "\$m"
  done

  # 5. Three-terminal dev stack (or tmux panes):
  #    a) Temporal dev server
  temporal server start-dev --db-filename ~/temporal.db

  #    b) Worker
  cd ~/Conduit-OSS-BSS/workers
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

  # 6. (optional, fourth terminal) Stripe webhook forwarding:
  stripe login
  stripe listen --forward-to localhost:3001/webhooks/stripe

═══════════════════════════════════════════════════════════════════════
EOF
