# Self-hosting the matchmaker

This runs the matchmaker, a TURN relay and HTTPS on one small Linux server (1 vCPU and 1 GB of RAM is plenty to start). Everything comes from [`deploy/`](https://github.com/jnr-rodrigues/tickback/tree/develop/deploy).

| Service      | What it does                                                                              | Ports                         |
| ------------ | ----------------------------------------------------------------------------------------- | ----------------------------- |
| `matchmaker` | Queues, ratings, signaling, verified results (image from GHCR, with the arena's verifier) | internal only                 |
| `caddy`      | HTTPS and `wss://` in front of the matchmaker, with automatic Let's Encrypt certificates  | 80, 443                       |
| `coturn`     | TURN relay for players behind symmetric NATs                                              | 3478 UDP+TCP, 49160–49400 UDP |

## 1. Server and DNS

1. Create a server with a public IPv4 address, running Ubuntu 24.04 or any Linux with Docker.
2. Point two DNS **A records** at it, for example `mm.example.com` (matchmaker) and `turn.example.com` (relay). One name for both also works.
3. Open the firewall: **TCP 80, 443, 3478**; **UDP 443, 3478, 49160–49400**.
4. Install Docker: `curl -fsSL https://get.docker.com | sh`.

## 2. Configure

```sh
git clone https://github.com/jnr-rodrigues/tickback.git
cd tickback/deploy
cp .env.example .env
openssl rand -base64 32   # run three times: MATCHMAKER_SECRET, TURN_SECRET, METRICS_TOKEN
nano .env                 # domains, the three secrets, ALLOWED_ORIGINS
```

- `MATCHMAKER_SECRET` signs the players' guest tokens. If it changes, everyone gets a new identity and a new rating.
- `TURN_SECRET` is shared by the matchmaker and coturn. Players never see it, only credentials derived from it that expire.
- `METRICS_TOKEN` protects `/metrics`, `/stats` and the dashboard.
- `ALLOWED_ORIGINS` lists the pages allowed to connect, such as the site that serves the game. The same list may read `/ice` (below).
- `ICE_RATE_PER_SECOND` (optional, default 5) limits how fast `/ice` hands out credentials, for all callers together.
- `READY_CHECK_MS` (optional) turns on the ready check: a found match waits this long (for example `15000`) for every player to accept. Whoever declines or does not answer leaves the queue; the others go back to it with their place kept. Clients must handle `ready-check`, `ready-update` and `ready-check-ended` and answer with `ready`.

## 3. Start

```sh
docker compose up -d
docker compose logs -f matchmaker   # JSON lines; look for "listening" with "verifier": true
```

Check from your own computer:

```sh
curl https://mm.example.com/health
curl -H "Authorization: Bearer $METRICS_TOKEN" https://mm.example.com/metrics | head
```

Open `https://mm.example.com/dashboard#token=<METRICS_TOKEN>` for the live dashboard.

`/ice` returns the STUN and TURN servers for matches started from an invite link, which do not go through the matchmaker; the arena asks for them when it knows its matchmaker, so invite matches also connect behind symmetric NATs. Credentials expire like a match's, and coturn's quotas (`--user-quota`, `--total-quota`, `--max-bps` in `compose.yml`) bound what anyone can do with them:

```sh
curl -H "Origin: https://jnr-rodrigues.github.io" https://mm.example.com/ice
```

## 4. Point the game at it

Build the demo with the matchmaker's address:

```sh
VITE_MATCHMAKER_URL=wss://mm.example.com/ws pnpm build
```

The **Find match** button appears. To check the relay, open the demo with `?relay=1` in two browsers: the match can then only connect through TURN.

## Updating and backups

- **Update**: `docker compose pull && docker compose up -d`. `MATCHMAKER_TAG` picks `latest` (production), `hml` or `dev`.
- **Back up ratings**: `docker compose cp matchmaker:/data/ratings.json ./ratings-backup.json`.
- If the GHCR package is private, run `docker login ghcr.io` once with a token that can read packages.

## Deploying from CI

Once the server runs, every push to `develop`, `homolog` or `master` can update it on its own. Production still waits for approval, like the game.

1. On the server, create a deploy user in the `docker` group that owns the clone, and give it a **dedicated** SSH key:

   ```sh
   ssh-keygen -t ed25519 -f tickback-deploy -N ''   # on your computer
   ```

2. In GitHub, go to **Settings → Environments** and set, for each environment that has a server:
   - **secrets**:
     - `DEPLOY_SSH_HOST`;
     - `DEPLOY_SSH_USER`;
     - `DEPLOY_SSH_KEY`: the private key;
     - `DEPLOY_SSH_KNOWN_HOSTS`: the output of `ssh-keyscan <host>`, which pins the server's host key.
   - **variables**:
     - `MATCHMAKER_URL`, for example `wss://mm.example.com/ws`. It also turns on **Find match** in that environment's build of the game.
     - optionally `DEPLOY_PATH`, the folder with `compose.yml` (default `tickback/deploy`).

The `matchmaker → server` job pulls the image built from that exact commit (`sha-<commit>`) and restarts only the matchmaker. It then checks that `/health` reports the new commit. Until the secrets exist, the job does nothing and leaves a notice.

## Security notes

- coturn refuses to relay into private, loopback, link-local and cloud-metadata addresses, so the relay cannot be used to reach the server's own network.
- Each player gets at most 4 relay allocations and 256 KB/s; the server as a whole gets 300 allocations.
- The matchmaker port is never published: only Caddy is reachable.
- Logs contain no tokens or IP addresses. Caddy's access logs are off by default.
