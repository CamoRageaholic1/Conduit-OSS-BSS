#!/usr/bin/env bash
# firewall-lockdown.sh
#
# Lock down the dev VM's firewall to a minimal allow-list:
#   - SSH (22)  : auto-detects recent successful root SSH source IPs from the
#                 journal, plus any extra IPs/CIDRs passed as args. If neither
#                 source produces an IP, the script ABORTS rather than
#                 leaving SSH wide open or fully closed.
#   - HTTP (80) and HTTPS (443) : Cloudflare IP ranges only. Anyone who
#                 finds the bare Linode IP and bypasses the Cloudflare
#                 proxy hits a closed port. CF ranges are fetched live
#                 from cloudflare.com/ips-v4 + /ips-v6.
#   - Everything else : DROP.
#
# Re-runnable: completely rebuilds the `conduit` firewalld zone each time.
# Lose access? Use Linode Lish console and re-run with --add-ip <yours>.
#
# Usage:
#   bash scripts/firewall-lockdown.sh                      # auto-detect IPs only
#   bash scripts/firewall-lockdown.sh 1.2.3.4              # plus an extra
#   bash scripts/firewall-lockdown.sh 1.2.3.4/29 fe80::/64 # CIDRs ok, IPv4/v6 ok

set -euo pipefail

log()  { printf '\033[1;32m[lockdown]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[lockdown]\033[0m %s\n' "$*"; }
fail() { printf '\033[1;31m[lockdown]\033[0m %s\n' "$*" >&2; exit 1; }

[ "$EUID" -eq 0 ] || fail "Run as root."

EXTRA_IPS=("$@")

# ── Detect recent SSH source IPs ─────────────────────────────────────
log "Scanning journal for recent successful SSH logins..."
mapfile -t DETECTED_IPS < <(
    journalctl -u sshd --since "30 days ago" --no-pager 2>/dev/null \
        | grep -E "Accepted publickey for root" \
        | awk '{
            for (i = 1; i <= NF; i++) if ($i == "from") print $(i+1)
          }' \
        | sort -u
)

if [ "${#DETECTED_IPS[@]}" -eq 0 ] && [ "${#EXTRA_IPS[@]}" -eq 0 ]; then
    fail "No SSH source IPs in journal AND no IPs passed as args. Aborting -- locking down with no SSH allow would brick remote access."
fi

ALL_SSH_IPS=("${DETECTED_IPS[@]}" "${EXTRA_IPS[@]}")
log "SSH will be allowed from:"
for ip in "${ALL_SSH_IPS[@]}"; do echo "    $ip"; done

# ── Fetch Cloudflare IP ranges ───────────────────────────────────────
log "Fetching Cloudflare IP ranges..."
CF_V4=$(curl -fsSL https://www.cloudflare.com/ips-v4 || true)
CF_V6=$(curl -fsSL https://www.cloudflare.com/ips-v6 || true)
if [ -z "$CF_V4" ]; then
    fail "Could not fetch Cloudflare IPv4 ranges. Network down? Refusing to lock down without them."
fi
CF_V4_COUNT=$(echo "$CF_V4" | wc -l)
CF_V6_COUNT=$(echo "$CF_V6" | wc -l)
log "  $CF_V4_COUNT IPv4 + $CF_V6_COUNT IPv6 Cloudflare ranges"

# ── Build the conduit zone ───────────────────────────────────────────
log "Rebuilding 'conduit' firewalld zone..."

# Delete first so we always start from a known-empty state. Ignore the
# "no such zone" error on a first run.
firewall-cmd --permanent --delete-zone=conduit 2>/dev/null || true
firewall-cmd --permanent --new-zone=conduit
firewall-cmd --permanent --zone=conduit --set-target=DROP

# Bind the zone to all interfaces. eth0 is the canonical primary on
# Linode but we use --change-interface (idempotent move from any zone).
PRIMARY_IFACE=$(ip -o -4 route show to default | awk '{print $5}' | head -1)
log "  Binding zone 'conduit' to $PRIMARY_IFACE"
firewall-cmd --permanent --zone=conduit --change-interface="$PRIMARY_IFACE"

# SSH rich rules per allowed source.
for ip in "${ALL_SSH_IPS[@]}"; do
    family=ipv4
    [[ "$ip" == *":"* ]] && family=ipv6
    firewall-cmd --permanent --zone=conduit --add-rich-rule="rule family=\"$family\" source address=\"$ip\" port port=\"22\" protocol=\"tcp\" accept" >/dev/null
done

# HTTP / HTTPS from Cloudflare only.
while IFS= read -r cidr; do
    [ -z "$cidr" ] && continue
    firewall-cmd --permanent --zone=conduit --add-rich-rule="rule family=\"ipv4\" source address=\"$cidr\" port port=\"80\" protocol=\"tcp\" accept" >/dev/null
    firewall-cmd --permanent --zone=conduit --add-rich-rule="rule family=\"ipv4\" source address=\"$cidr\" port port=\"443\" protocol=\"tcp\" accept" >/dev/null
done <<< "$CF_V4"

while IFS= read -r cidr; do
    [ -z "$cidr" ] && continue
    firewall-cmd --permanent --zone=conduit --add-rich-rule="rule family=\"ipv6\" source address=\"$cidr\" port port=\"80\" protocol=\"tcp\" accept" >/dev/null
    firewall-cmd --permanent --zone=conduit --add-rich-rule="rule family=\"ipv6\" source address=\"$cidr\" port port=\"443\" protocol=\"tcp\" accept" >/dev/null
done <<< "$CF_V6"

# Make it the default zone so any new interfaces inherit it.
firewall-cmd --set-default-zone=conduit

# Apply.
firewall-cmd --reload

log "Done."
echo
log "Active configuration:"
firewall-cmd --zone=conduit --list-all | head -40
echo
log "If you've lost SSH access, re-run via Lish with: bash $0 <your-ip>"
