<p align="center">
  <img src="docs/logo.svg" width="64" height="64" alt="" />
</p>

<h1 align="center">Vigil</h1>

<p align="center">
  Uptime monitoring that finds what to watch.<br />
  Vigil asks Pangolin and Arcane what you run, watches every resource and container by itself,<br />
  knows what depends on what, and when a host goes down sends one message naming it, not forty.
</p>

<p align="center"><a href="https://vitafortis.github.io/vigil/">Website and docs</a></p>

<p align="center">
  <img src="docs/screenshots/overview.png" alt="Vigil's monitors: what's down first, with what's down because of it" />
</p>

## Features

- **Discovery from Pangolin** (Cloud or self-hosted, through its Integration API): every **resource**, judged by Pangolin's own target health checks and site tunnel, and by checking its public address from here, the way a visitor would. Every **site** (Newt tunnel) too.
- **Discovery from Arcane** (3.0+): every **environment** (Docker host) and its **containers**: down when stopped, restarting, paused, or unhealthy by their Docker healthcheck. Label a container `vigil.ignore=true` to skip it, or `vigil.tags=media,critical` to tag it. Containers are matched by name, so recreating one keeps its history.
- **Compose projects**: a project of two or more containers gets a monitor of its own: **up**, **partial** (*2 of 4 up*) or **down**, with its own history and a place on status pages. Its containers fold under it on the Monitors page, and when one goes down you get one alert, about the project. Ignore a project to ignore all its containers, including ones added later, or skip it with `project:name`.
- **Kept in step**: new things are watched at the next sync (or wait for you to say watch or ignore), ignored ones stay ignored, and ones that disappear are set aside for you to delete. Skip names with patterns (`*-backup`, `project:test-*`).
- **One outage, one alert**: containers depend on their environment and on reaching Arcane. Pangolin resources depend on their site and on the container their target points at, matched by container name, alias, address or published port. Your own monitors can depend on anything. When something goes down, whatever went down *because* of it is listed under it, not sent separately, and alerts wait a few seconds so they go out together. If the server running Arcane and Newt dies, you get one message naming the Arcane connection and the tunnel, with every container and resource behind them listed. You get one recovery when it's back.
- **Checks of your own**: HTTP(S) with method, headers, body, accepted status codes, keyword (or its absence), JSON value, redirects and TLS options; TCP ports; ping; DNS records (any type, any resolver, expected value). **Try it** before saving.
- **Certificates**: every HTTPS check reads the certificate and warns before it expires.
- **Calm alerts**: a monitor is down only after a few failed checks in a row, rechecked every 20 s while failing. You get reminders while it stays down, and a recovery that says how long it was down.
- **Notifications**: Slack, Discord, Microsoft Teams, email (any SMTP server), text messages through Twilio, ntfy, Gotify, Telegram, Pushover, Matrix, Apprise (100+ more), and any webhook, with a JSON template. **Send a test** from the form.
- **Routing**: default channels get everything. **Rules** add channels for some monitors (by connection, kind, tag or name), or send those monitors only to some channels. A monitor can also pick its own channels. Each monitor shows where its alerts go.
- **Maintenance windows**: once, daily or weekly, for everything, a connection, a tag or chosen monitors. Checks keep running; nothing alerts, and uptime doesn't count them.
- **History**: every check for 30 days and hourly summaries for a year. Each monitor shows uptime over 24 hours to 90 days, a response-time chart from 1 hour to 90 days, and every change of status.
- **Status pages**: public pages at `/status/<name>` for the people who use your services. They show what's up, 90 days of daily uptime, planned maintenance and recent outages, and nothing else from Vigil.
- **Heartbeat**: Vigil pings a dead man's switch (healthchecks.io, Uptime Kuma push, Cronitor) every minute, so you hear about it when Vigil itself, or the machine it runs on, stops.
- **Sign-in your way**: a local admin, single sign-on with any OpenID Connect provider, or your reverse proxy's forward auth, with rules for **admins**, **members** (monitors, maintenance, status pages) and **viewers**.
- **Encrypted secrets**: API keys, webhook URLs, tokens and passwords are sealed with AES-256-GCM and never sent back to the browser.
- **⌘K** finds any monitor or page. **Light and dark**, phone-friendly, on the same design system as Orbital, Wharf, Coffer, Atrium and Saga, in amber (hue 75).

## Run it

Run Vigil **somewhere other than what it watches**: a NAS, a Pi, a small VPS. Then it can still tell you when the rest goes down.

```sh
docker compose up -d
```

Open `http://<this-host>:3080`, create the admin account, and connect Pangolin and Arcane. See [compose.yaml](compose.yaml) for the options.

**Unraid**: copy [unraid/vigil.xml](unraid/vigil.xml) to `/boot/config/plugins/dockerMan/templates-user/my-vigil.xml`, then **Docker → Add Container → vigil**.

**Back up the data volume**: it holds the database and `secret.key`, which decrypts the stored API keys and notification secrets (or set `VIGIL_SECRET_KEY`).

<p align="center">
  <img src="docs/screenshots/monitor.png" alt="A stopped container, with the Pangolin resource that depends on it" width="720" />
  <img src="docs/screenshots/phone.png" alt="Monitors on a phone" width="240" />
</p>

### Connecting Pangolin

In Pangolin: **Organization → API Keys → Generate**, with **List Resources**, **List Targets** and **List Sites**. In Vigil: the API address (`https://api.pangolin.net/v1` for Pangolin Cloud), the organization ID, and the key.

For resources behind Pangolin's sign-in, the public address answers with the sign-in page. Turn on **health checks on the targets** in Pangolin so Vigil hears about the app itself.

### Connecting Arcane

In Arcane: **Settings → API Keys → Create**. In Vigil: Arcane's address and the key (`arc_…`), and which environments to watch (all by default).

### Environment

| Variable | |
| --- | --- |
| `VIGIL_DATA_DIR` | Database and key file. `/data` in the image. |
| `VIGIL_SECRET_KEY` | Master key for stored secrets, e.g. from `openssl rand -hex 32`. Unset: a random key in `$VIGIL_DATA_DIR/secret.key`. Changing it makes stored secrets unreadable. |
| `VIGIL_ADMIN_EMAIL`, `VIGIL_ADMIN_PASSWORD` | Create the admin on start instead of in the setup screen. |
| `VIGIL_AUTH=disabled` | No sign-in at all. Only on a fully trusted network. |
| `VIGIL_CHECKS=off` | Don't run checks, syncs or notifications. |
| `TZ` | The time zone maintenance windows are written in. |
| `PROTOCOL_HEADER`, `HOST_HEADER` | Behind a TLS-terminating proxy: `x-forwarded-proto`, `x-forwarded-host`. |

## Develop

```sh
pnpm install
pnpm dev        # http://localhost:3080
pnpm check && pnpm test && pnpm build
```

SvelteKit with Svelte 5 and Tailwind 4. Node 24's `node:sqlite` and `node:crypto` only, with no runtime dependencies. The [docs](site/docs) are built into the website by `scripts/build-site.mjs`.

## License

Apache 2.0.
