# Self-hosted GitHub Actions runner on ct200

This runner pulls every push to `main` (after CI passes) and deploys
Conduit locally on ct200. No inbound SSH required — the runner polls
GitHub outbound through the existing Cloudflare Tunnel.

## One-time setup on ct200

Run these commands as `root` on ct200 (10.0.0.69):

```bash
# 1. Create the runner user (or reuse an existing service user).
useradd -m -s /bin/bash gh-runner || true
usermod -aG sudo gh-runner

# 2. Give the runner passwordless sudo for the specific commands the
#    deploy workflow needs. Edit /etc/sudoers.d/gh-runner:
cat > /etc/sudoers.d/gh-runner <<'EOF'
gh-runner ALL=(ALL) NOPASSWD: /usr/bin/systemctl restart conduit-api
gh-runner ALL=(ALL) NOPASSWD: /usr/bin/systemctl restart conduit-worker
gh-runner ALL=(ALL) NOPASSWD: /usr/bin/systemctl reload caddy
gh-runner ALL=(ALL) NOPASSWD: /usr/bin/mkdir -p /opt/conduit/*, /var/www/conduit
gh-runner ALL=(ALL) NOPASSWD: /usr/bin/rsync *
gh-runner ALL=(ALL) NOPASSWD: /usr/bin/journalctl *
gh-runner ALL=(conduit) NOPASSWD: /opt/conduit/workers/.venv/bin/pip *
EOF
chmod 440 /etc/sudoers.d/gh-runner

# 3. Switch to the runner user and download the runner binary.
su - gh-runner
mkdir -p actions-runner && cd actions-runner

# Grab the latest release tarball -- match your platform (x64 for ct200).
LATEST=$(curl -s https://api.github.com/repos/actions/runner/releases/latest \
  | grep '"tag_name"' | head -1 | sed 's/.*"v\(.*\)".*/\1/')
curl -O -L "https://github.com/actions/runner/releases/download/v${LATEST}/actions-runner-linux-x64-${LATEST}.tar.gz"
tar xzf actions-runner-linux-x64-${LATEST}.tar.gz
```

## Register with GitHub

On the GitHub repo page:
**Settings → Actions → Runners → New self-hosted runner.**

Copy the `./config.sh --url ... --token ...` command and run it as
`gh-runner` on ct200.

When it prompts:
- **Name**: `conduit-ct200`
- **Labels**: add `conduit-ct200` (in addition to the defaults). The
  deploy workflow targets `runs-on: [self-hosted, conduit-ct200]` so the
  label must match.
- **Work folder**: accept the default (`_work`)

## Run as a systemd service

```bash
# Still as gh-runner, in ~/actions-runner:
sudo ./svc.sh install gh-runner
sudo ./svc.sh start

# Verify
sudo ./svc.sh status
systemctl status actions.runner.CamoRageaholic1-Conduit-OSS-BSS.conduit-ct200.service
```

## Verify

Push any small change to `main`. After CI passes:

1. The `Deploy to ct200` workflow should appear in the Actions tab.
2. It executes on the self-hosted runner.
3. Visit https://conduit.camozeroday.dev/ and look for the brand
   asset under `/brand/mark2.svg` — it should return ~290KB once the
   deploy lands. (Pre-deploy, the same URL returns the SPA's
   ~398-byte `index.html` fallback through Caddy.)

## Troubleshooting

- **Runner shows offline in GitHub**: the systemd service crashed.
  `sudo ./svc.sh status` and `journalctl -u actions.runner.* -n 100`.
- **Deploy fails on sudo**: a command in the workflow isn't covered by
  `/etc/sudoers.d/gh-runner`. Add the exact command path with NOPASSWD.
- **Deploy succeeds but site doesn't update**: Caddy is probably serving
  cached files. `sudo systemctl reload caddy` and `curl -I
  https://conduit.camozeroday.dev/brand/mark2.svg` to confirm size.
- **Removing the runner**: `./config.sh remove --token <removal-token>`
  using a removal token from the same Settings page.

## Security note

The runner has shell access to ct200 and can run anything in the
deploy workflow. Treat the GitHub repo's main branch as production
trust: only operators with merge rights should be able to push to
main. Review every PR before merging.
