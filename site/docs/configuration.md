# Configuration

Almost everything is set in the web UI. Environment variables:

| Variable | |
|---|---|
| `VIGIL_DATA_DIR` | Database and key file. `/data` in the image. |
| `VIGIL_SECRET_KEY` | Master key for stored API keys and notification secrets. Generate one with `openssl rand -hex 32`. Unset: a random key in `$VIGIL_DATA_DIR/secret.key`. Set it before adding connections and channels: changing it later makes their stored secrets unreadable. |
| `VIGIL_ADMIN_EMAIL`, `VIGIL_ADMIN_PASSWORD`, `VIGIL_ADMIN_NAME` | Create the admin on start instead of in the setup screen. |
| `VIGIL_AUTH=disabled` | No sign-in at all, whatever the settings say. Only on a fully trusted network, or to get back in. |
| `VIGIL_CHECKS=off` | Don't run checks, syncs or notifications (for working on the UI). |
| `TZ` | The time zone maintenance windows are written in. |
| `PROTOCOL_HEADER`, `HOST_HEADER` | Behind a reverse proxy that terminates TLS: `x-forwarded-proto`, `x-forwarded-host`. |

## Settings

| Setting | Default | |
|---|---|---|
| Check every | 60 s | New monitors you add. Connections have their own. |
| Down after | 3 fails | Failed checks in a row before *down*. |
| Timeout | 10 s | |
| Wait before sending | 20 s | So related alerts go out as one message. |
| Remind while down | 240 min | 0: never. |
| Public address | | For links in notifications and the SSO callback. |
| Keep every check | 30 days | |
| Keep hourly summaries | 365 days | Uptime, long charts, status pages. |

## Heartbeat

Vigil can't tell you it's down. Give it a **heartbeat URL** (Settings) and it calls the URL every minute. A dead man's switch there alerts you when the calls stop. Some services that do this:

- [healthchecks.io](https://healthchecks.io) (free, or self-hosted);
- Uptime Kuma's *Push* monitor;
- Cronitor;
- Better Stack.

Settings shows whether the last call was answered.

## Health

`GET /api/health` answers `{"ok":true}` without signing in, for Docker's healthcheck and your other monitors.
