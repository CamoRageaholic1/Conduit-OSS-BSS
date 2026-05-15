# Conduit Inventory API — LXC Deploy Guide

This guide assumes the Conduit main API is already running on the LXC and
Caddy is serving conduit.camozeroday.dev with TLS.

## 1. Install MongoDB 8

Run these as root or with sudo:

```bash
curl -fsSL https://www.mongodb.org/static/pgp/server-8.0.asc \
  | gpg --dearmor -o /usr/share/keyrings/mongodb-server-8.0.gpg

echo "deb [ arch=amd64,arm64 signed-by=/usr/share/keyrings/mongodb-server-8.0.gpg ] \
  https://repo.mongodb.org/apt/ubuntu jammy/mongodb-org/8.0 multiverse" \
  | tee /etc/apt/sources.list.d/mongodb-org-8.0.list

apt-get update && apt-get install -y mongodb-org
systemctl enable mongod
systemctl start mongod
```

Create the conduit_inventory database user:

```bash
mongosh admin --eval "
db.createUser({
  user: 'conduit',
  pwd:  'CHANGE_ME_STRONG_PASSWORD',
  roles: [{ role: 'readWrite', db: 'conduit_inventory' }]
})
"
```

## 2. Migrate production data from linode-prod-1

On linode-prod-1, dump the old fiberflow database:

```bash
mongodump --uri="mongodb://fiberflow:OLD_PASS@127.0.0.1:27017/fiberflow" \
  --out=/tmp/fiberflow-dump
```

Copy the dump to the LXC (replace LXC_IP with the actual address):

```bash
scp -r /tmp/fiberflow-dump conduit@LXC_IP:/tmp/fiberflow-dump
```

On the LXC, restore with namespace rename:

```bash
mongorestore \
  --uri="mongodb://conduit:CHANGE_ME_STRONG_PASSWORD@127.0.0.1:27017/conduit_inventory" \
  --nsFrom="fiberflow.*" \
  --nsTo="conduit_inventory.*" \
  /tmp/fiberflow-dump
```

Verify the data landed:

```bash
mongosh --eval "use conduit_inventory; db.items.countDocuments()"
```

## 3. Install the Node application

```bash
mkdir -p /opt/conduit/inventory
cp -r /path/to/Conduit-OSS-BSS/inventory/backend /opt/conduit/inventory/backend
cd /opt/conduit/inventory/backend
npm install --production
```

## 4. Create the environment file

```bash
mkdir -p /etc/conduit
cat > /etc/conduit/inventory.env << 'EOF'
PORT=5001
NODE_ENV=production
MONGODB_URI=mongodb://conduit:CHANGE_ME_STRONG_PASSWORD@127.0.0.1:27017/conduit_inventory
JWT_SECRET=SAME_VALUE_AS_CONDUIT_API_JWT_SECRET
ALLOWED_ORIGINS=https://conduit.camozeroday.dev
ALERT_MANAGER_EMAIL=your@email.com
ALERT_CC_EMAIL=
SMTP_HOST=
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=
SMTP_PASS=
EMAIL_FROM=
ALERT_CRON_SCHEDULE=0 6 * * *
EOF
chmod 600 /etc/conduit/inventory.env
```

The JWT_SECRET must match the value in the Conduit main API's environment
file exactly. Tokens issued by the Conduit login endpoint are verified here
using the same secret.

## 5. Install and start the systemd service

```bash
cp /path/to/Conduit-OSS-BSS/inventory/deploy/conduit-inventory.service \
  /etc/systemd/system/conduit-inventory.service

systemctl daemon-reload
systemctl enable conduit-inventory
systemctl start conduit-inventory
systemctl status conduit-inventory
```

Check the logs:

```bash
journalctl -u conduit-inventory -f
```

## 6. Wire up Caddy

Open /etc/caddy/Caddyfile and inside the conduit.camozeroday.dev block add:

```
handle_path /api/inventory/* {
    reverse_proxy localhost:5001
}
```

Then reload:

```bash
caddy reload --config /etc/caddy/Caddyfile
```

## 7. Verify end-to-end

```bash
curl -s https://conduit.camozeroday.dev/api/inventory/items/health
# Expected: {"status":"ok","service":"conduit-inventory-api"}
```

Log in to the Conduit web UI and confirm the Inventory link appears in the
sidebar. Low-stock email alerts will fire at 6 AM daily if SMTP is configured.
