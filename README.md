# CarStats

A personal car logging app: fuel fill-ups, maintenance/service history (with
invoice/photo attachments), due-date/due-mileage reminders, and a cost
dashboard. Backend is FastAPI + SQLModel + SQLite; frontend is React + Vite +
TypeScript. Access is gated behind Google OAuth, restricted to an allowlist
of Google accounts that all share the same car log.

## Local development

Always use `127.0.0.1`, never `localhost`: the browser treats them as different
sites, so a sign-in started on one loses its cookie on the other and fails with
"Nepodařilo se přihlásit".

### One-time setup

1. `cp backend/.env.example backend/.env` and fill in:
   - `CARSTATS_SESSION_SECRET`: `openssl rand -hex 32`
   - `CARSTATS_ALLOWED_EMAILS`: your Google account
   - `CARSTATS_GOOGLE_CLIENT_ID` / `CARSTATS_GOOGLE_CLIENT_SECRET`: from a Google OAuth
     client (see step 4 of the production setup) that lists
     `http://127.0.0.1:8000/auth/callback` as an authorized redirect URI, which is
     also what `CARSTATS_OAUTH_REDIRECT_URL` must say.
2. Optionally, `./restore.sh` to work against a copy of the production data (see
   [Restoring](#restoring)).

### Running the app (after every pull or change)

```bash
./run_dev.sh
```

It installs dependencies, applies migrations, starts the backend (:8000) and the
Vite dev server (:5173) on `127.0.0.1` only, and opens **http://127.0.0.1:5173** in
Firefox. Sign in there the first time (and every 30 days). Code edits reload on
their own; Ctrl+C stops everything. Rerun it after a `git pull` or a change to
dependencies or migrations.

### Checks before committing

```bash
(cd backend && uv run pytest && uv run ruff check . && uv run basedpyright)
(cd frontend && npm run build && npm run lint)
```

API docs are at http://127.0.0.1:8000/docs (sign in first).

## Production deployment (Oracle Cloud free VM + Cloudflare Tunnel)

This runs the whole app as one Docker container, always-on, at zero cost:
an Oracle Cloud "Always Free" VM for compute + persistent disk, and a
Cloudflare Tunnel for public HTTPS access without opening any ports.

### One-time setup

1. **Create the VM**: Oracle Cloud Console → Compute → Instances → Create
   Instance. Pick an "Always Free" eligible shape (an Ampere A1 or VM.Standard.E2.1.Micro).
   Ubuntu or Oracle Linux both work fine, since the app runs entirely inside
   Docker; make sure a public IP is assigned.

   If you're on E2.1.Micro (1 GB nominal, about 0.5 GB usable), add swap before installing anything —
   `dnf`/`apt` dependency resolution across several repos can otherwise choke
   the machine into unresponsive swap-thrashing (swap alone isn't enough on
   Oracle Linux; see "Keeping the VM patched" for the repo that causes this):
   ```bash
   sudo fallocate -l 2G /swapfile
   sudo chmod 600 /swapfile
   sudo mkswap /swapfile
   sudo swapon /swapfile
   echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
   ```
2. **Install Docker** on the VM:

   On Ubuntu:
   ```bash
   curl -fsSL https://get.docker.com | sh
   sudo usermod -aG docker $USER
   ```

   On Oracle Linux (the convenience script above doesn't support it):
   ```bash
   sudo dnf config-manager --add-repo=https://download.docker.com/linux/centos/docker-ce.repo
   sudo dnf install -y docker-ce docker-ce-cli containerd.io docker-compose-plugin
   sudo systemctl enable --now docker
   sudo usermod -aG docker $USER
   ```

   (log out/in for the group change to apply)
3. **Clone this repo** onto the VM.
4. **Create a Google OAuth client**: Google Cloud Console → APIs & Services →
   Credentials → Create OAuth client ID (Web application). Add
   `https://<your-tunnel-hostname>/auth/callback` as an authorized redirect
   URI once you know it from step 5.
5. **Create a Cloudflare Tunnel**: Cloudflare Zero Trust dashboard → Networks
   → Tunnels → Create a tunnel. Point its public hostname at
   `http://app:8000` (the `app` service name from `docker-compose.yml`).
   Copy the tunnel token.
6. **Configure secrets**: on the VM, `cp .env.example .env` and fill in
   `CARSTATS_GOOGLE_CLIENT_ID`, `CARSTATS_GOOGLE_CLIENT_SECRET`,
   `CARSTATS_OAUTH_REDIRECT_URL` (the tunnel hostname from step 5),
   `CARSTATS_ALLOWED_EMAILS` (a comma-separated list of the Google accounts
   allowed to sign in — all of them see and edit the same car log; the list is
   re-checked on every request, so removing an address and redeploying locks
   that account out immediately, even if it is already signed in), and
   `CLOUDFLARE_TUNNEL_TOKEN` from step 5. Generate `CARSTATS_SESSION_SECRET`
   with `openssl rand -hex 32` — the app refuses to start if it is missing or
   shorter than 32 characters, so a deploy can never silently fall back to a
   guessable session key. Leave `CARSTATS_COOKIE_SECURE` commented out: the
   session cookie then takes its `Secure` flag from the https redirect URL you
   just set.
7. **Make the image public**: the first CI run on `main` pushes
   `ghcr.io/lousapetr/carstats` to the GitHub Container Registry, likely as a
   private package. In GitHub → the package's *Package settings* → *Change
   visibility*, make it public, so the VM pulls it anonymously and needs no
   registry credentials. A public package cannot be made private again (only
   deleted and republished). This exposes nothing the public repo doesn't:
   CI builds from a clean checkout, the Dockerfile has no build arguments or
   secrets, and the real ones come from `.env` at runtime and the data from the
   volume. Keep it that way — never add a build `ARG`/`COPY` that carries a
   secret.
8. **Deploy**: `./deploy.sh`

### Subsequent deploys

After pushing changes and once CI is green, on the VM: `./deploy.sh` — checks
that CI passed for the latest pushed commit (it refuses while CI is still
running or failed), pulls the image CI pushed for it
(`ghcr.io/lousapetr/carstats:<sha>`) and the newest `cloudflared`, fast-forwards
the checkout, and restarts the containers. Nothing is built on the VM. The
deployed tag is pinned in the untracked `docker-compose.override.yml`, so every
later plain `docker compose` command uses the same image. A missing image
(green CI but a failed push) is a refusal, never a fallback to an older one.
`./deploy.sh --force` skips the CI check (e.g. during a GitHub outage) and, if
the image is missing, builds it on the VM with `docker build --pull` — the
slow path, around 20 minutes on E2.1.Micro. After a successful start it removes
all but the newest three app images. If a release renames a
setting, update `.env` first: unknown `CARSTATS_*` variables are rejected, so a
leftover key stops the app from starting. The SQLite database and uploaded
files live in the `carstats_data` Docker volume and survive redeploys.

To build the image from the checkout instead of pulling it (locally, or to test
a Dockerfile change):
`docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build`.

**Security updates.** CI builds with `pull: true`, so every image starts from
the current base images, and a weekly scheduled CI run rebuilds `main` even
without commits and republishes `:<sha>` (plus `:main` and a dated
`:<sha>-<YYYYMMDD>`). `./deploy.sh` always pulls the tag, even when the checkout
has not moved, so the next deploy picks up patched base images; `cloudflared`
is pulled on every deploy as well. Between deploys, a weekly cron job pulls
both (see "Keeping the VM patched").
GitHub disables scheduled workflows after 60 days without repository activity
(and emails about it); re-enable the CI workflow in the Actions tab, or the
weekly rebuild silently stops.

**Rolling back** to an earlier commit's image without a rebuild (any commit
pushed to `main` since the switch to CI-built images has one):

```bash
printf 'services:\n  app:\n    image: ghcr.io/lousapetr/carstats:%s\n' <full-sha> > docker-compose.override.yml
docker compose pull app && docker compose up -d app
```

The checkout stays where it was, and the next `./deploy.sh` goes back to the
upstream tip. Migrations don't run backwards: if the bad release migrated the
database, restore the pre-migration snapshot (below) as well.

### Backups

The Docker volume protects data from redeploys, but not from losing the VM
itself, so `backup.sh` copies the database and attachments off-box to Google
Drive.

**One-time setup**, on the VM:

1. Install rclone: `curl https://rclone.org/install.sh | sudo bash`
2. Configure a Google Drive remote named `gdrive`: `rclone config` → `n` (new
   remote) → name it `gdrive` → storage type `drive`. The VM has no browser,
   so when it asks to auto-open one, answer `N` and instead run
   `rclone authorize "drive"` on your own laptop (with rclone installed
   there too), sign in when the browser opens, then paste the token it
   prints back into the VM's prompt.
3. Verify: `rclone lsd gdrive:` should run without error (an empty listing
   is fine — the folder is created on first backup).
4. Add a daily cron job: `crontab -e`, then add a line like:
   ```
   0 3 * * * /home/opc/carstats/backup.sh >> /home/opc/carstats/backup.log 2>&1
   ```
   (adjust the path to wherever you cloned the repo). The OS-update timer in
   "Keeping the VM patched" — and the reboot that can follow it — is scheduled
   an hour after this slot, so if you move it, move that too.

Backups land in the `carstats-backups` folder on Drive as
`carstats-backup-<timestamp>-<hash>.tar.gz`, containing the SQLite database and
the `uploads/` directory. `<hash>` fingerprints the data, and a run whose hash
matches the newest archive uploads nothing. After each new upload, backups
older than 30 days are pruned; a skipped run prunes nothing, so the newest
backup is kept however old it gets. `RCLONE_REMOTE` (default
`gdrive:carstats-backups`) and `REMOTE_RETENTION_DAYS` can be set in `.env` or
the environment.

### Restoring

`restore.sh` pulls an archive back down and puts it in place. It defaults to
the newest backup and to the local dev database, so working against real data
is just:

```bash
./restore.sh                 # newest backup -> backend/data/ (runs alembic upgrade head)
./restore.sh --list          # what's on the remote
./restore.sh --archive carstats-backup-20260922-141328.tar.gz
```

The previous dev database is renamed to `carstats.db.replaced-<timestamp>`
rather than deleted.

To restore production itself (on the VM, e.g. after rebuilding the box or a
bad data mishap):

```bash
./restore.sh --prod          # add -y to skip the confirmation prompt
```

That snapshots the live database to `/app/data/pre-restore-<timestamp>.db`
inside the volume first, stops the `app` container while the files are
swapped in, and starts it again — the entrypoint runs `alembic upgrade head`,
so an older backup is migrated forward on the way up.

Migration downgrades are not supported: `alembic downgrade` past a migration
that would lose data (e.g. the currency or `full_tank` columns) refuses to run.
Recovering from a bad deploy means restoring a backup as above, or the
pre-migration snapshot below.

### Pre-migration snapshots

When a container start has migrations to apply, the entrypoint first copies the
database to `/app/data/pre-migration.db` in the volume, and once they succeed
renames it to `pre-migration-<timestamp>.db` (the newest five are kept). While a
migration keeps failing, the un-timestamped file is the state before the first
attempt. Attachments are not included. To go back to a snapshot, pin the image
of the commit that ran before the migration – newer code would migrate it again
(see "Rolling back" above) – and:

```bash
docker compose run --rm --no-deps --entrypoint sh app -c 'ls -l /app/data/pre-migration*.db'
docker compose pull app
docker compose stop app
docker compose run --rm --no-deps --entrypoint sh app -c '
  cd /app/data && cp pre-migration-<timestamp>.db carstats.db && rm -f carstats.db-journal carstats.db-wal carstats.db-shm'
docker compose up -d app
```

### Logs

Both containers log to the systemd journal (`docker-compose.yml`), so their logs
survive redeploys, and reboots too once `/var/log/journal` exists (see
"Verifying" in "Keeping the VM patched"). The journal caps its own size.

```bash
docker compose logs -f app                                     # current container, live
journalctl CONTAINER_NAME=carstats-app-1 --since '7 days ago'  # across deploys
journalctl CONTAINER_NAME=carstats-cloudflared-1 -n 100
```

`recent_errors.sh` prints the app's latest warnings and errors (last 30 days by
default, or e.g. `./recent_errors.sh '7 days ago'`), or a green check when there
are none. To see them at every SSH login, add it on the VM once (adjust the path):

```bash
echo '~/carstats/recent_errors.sh' >> ~/.bash_profile
```

### Keeping the VM patched

OS updates stay out of `deploy.sh`: a repo failure there would abort the script
before `docker compose up -d` and leave the app down, and on E2.1.Micro a `dnf`
solve on top of a deploy invites the swap-thrashing from step 1.

**Disable two Oracle Linux repos first** — on a 1 GB box this is the part that
matters:

```bash
sudo dnf config-manager --set-disabled ol9_oci_included,ol9_ksplice
```

`ol9_oci_included` ships 182 MB of metadata that needs over a gigabyte of RAM to
expand, so `dnf upgrade` appears to hang forever without ever reaching
`ol9_baseos_latest`/`ol9_appstream`. It carries no security errata, so the only
loss is updates to `tuned-profiles-oci*`; use `--enablerepo=ol9_oci_included`
for a one-off. `ol9_ksplice` (32 MB) is a milder case of the same tax, and
Ksplice's no-reboot kernel patching is pointless given the reboots below.

**Automatic security updates:**

```bash
sudo dnf install -y dnf-automatic
```

In `/etc/dnf/automatic.conf`:

```ini
[commands]
upgrade_type = security
apply_updates = yes
reboot = when-changed

[emitters]
emit_via = stdio,motd
```

`security` keeps each transaction small, which matters on 1 GB. `reboot` does
nothing without `apply_updates = yes`, and `when-changed` beats `when-needed`
here because the latter's hint list is short (kernel, `glibc`, `systemd`,
`dbus`, `linux-firmware`) and misses `openssl`, leaving `sshd`/`dockerd` on the
old library. `motd` writes the last run's summary to `/etc/motd`, shown at SSH
login (empty when nothing was found). Leave `email` out — there's no MTA.

Move the run clear of the backup — `sudo systemctl edit dnf-automatic.timer`:

```ini
[Timer]
OnCalendar=
OnCalendar=*-*-* 04:00
RandomizedDelaySec=0
Persistent=false
```

The empty `OnCalendar=` is required to clear the packaged 06:00 entry, since
these directives are additive. `Persistent=false` stops a missed run from firing
at boot, where it could land on a backup.

Optionally let `dnf` throttle rather than push the app into swap —
`sudo systemctl edit dnf-automatic.service`:

```ini
[Service]
MemoryHigh=450M
```

```bash
sudo systemctl enable --now dnf-automatic.timer
```

**The backup must come first** and finish undisturbed: `backup.sh` snapshots
through `docker compose exec -T app`, so it fails outright if the container is
stopped or the box is mid-reboot.

| When | What |
| --- | --- |
| 03:00 daily | `backup.sh` (cron) |
| 04:00 daily | `dnf-automatic.timer` |
| ~04:05, if packages changed | reboot (`reboot_command` defaults to `shutdown -r +5`) |
| 06:00 Monday | image refresh (cron, below) |

`dnf-automatic` itself never touches the containers; the hour of separation is
there so a slow backup can't meet a dependency solve. If you move the backup
cron, move the timer's `OnCalendar` by the same amount.

**Monthly, by hand.** `upgrade_type = security` only moves packages carrying an
advisory, and `docker-ce-stable` publishes no errata metadata at all, so the
unattended job never updates the Docker daemon. Run a full upgrade with the app
stopped — not around 03:00:

```bash
cd ~/carstats && docker compose down
sudo dnf upgrade -y
docker compose up -d
sudo dnf needs-restarting -r || sudo reboot
```

`docker compose down` *removes* the containers, so `restart: unless-stopped`
cannot bring them back after a reboot — always `up -d` before rebooting.
`needs-restarting -r` exits 1 when a reboot *is* needed, hence `||`, not `&&`.

**Weekly image refresh.** A cron job pulls the newest `cloudflared:latest` and
CI's weekly rebuild of the *deployed* app tag (pinned in
`docker-compose.override.yml`), recreating only containers whose image changed.
It never deploys a new commit, so no migration runs unattended. `crontab -e`:

```
0 6 * * 1 cd ~/carstats && { docker compose pull -q && docker compose up -d && docker image prune -f; } 2>&1 | logger -t carstats-refresh
```

It must run after CI's scheduled rebuild (the `cron:` in
`.github/workflows/ci.yml`, in UTC) has finished; if that run failed, the job
finds nothing new. Check it with `journalctl -t carstats-refresh`.

**Verifying:** the journal only survives reboots once `/var/log/journal` exists:

```bash
sudo mkdir -p /var/log/journal && sudo systemctl restart systemd-journald
```

```bash
systemctl list-timers dnf-automatic.timer
journalctl -u dnf-automatic --since '7 days ago'
journalctl -u dnf-automatic -b -1     # run before the last reboot
sudo dnf history list | head          # what each night changed
sudo dnf history info <ID>            # details, incl. scriptlet output for EE
sudo tail /var/log/dnf.log /var/log/dnf.rpm.log
last -x reboot | head                 # reboots should follow upgrade nights
uname -r                              # matches the newest installed kernel
sudo dnf needs-restarting -r          # exits 1 if a reboot is still pending
sudo dnf-automatic --no-installupdates  # dry run: downloads, installs nothing
```

### Exchange rates

Exchange rates come automatically from the Czech National Bank's daily fixing
(already CZK-denominated) – no cron job or manual upkeep needed. Each entry is
saved with the fixing valid on its own date; fetched fixings are cached in the
database for good. See `app/currency/service.py` and `app/currency/cnb_client.py`.

To reset the stored rates of all dated foreign-currency entries to the fixing of
their date (back up first, see `backup.sh`; entries whose fixing can't be fetched
are skipped and reported, so it is safe to re-run):

```bash
docker compose exec app uv run python -m app.currency.recalculate_rates          # list the changes
docker compose exec app uv run python -m app.currency.recalculate_rates --apply  # save them
```
