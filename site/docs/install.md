# Install

Vigil is one container with a data volume. It needs no Docker socket: container states come from Arcane.

## Where to run it

Run Vigil **on a different machine from the ones it watches**: a NAS, a Raspberry Pi, a small VPS. If it runs on the server it watches, it goes down with it and can't tell you. Then set a [heartbeat](configuration.html#heartbeat) so something outside tells you if Vigil itself stops.

## Docker Compose

```sh
mkdir vigil && cd vigil
curl -fsSLO https://raw.githubusercontent.com/vitafortis/vigil/main/compose.yaml
docker compose up -d
```

Open `http://<this-host>:3080` and create the admin account. Next, Vigil takes you to **Connections**.

The image is `ghcr.io/vitafortis/vigil`, for `amd64` and `arm64`.

## Unraid

The repository has a template at [`unraid/vigil.xml`](https://github.com/vitafortis/vigil/blob/main/unraid/vigil.xml). To use it:

1. Copy it to `/boot/config/plugins/dockerMan/templates-user/my-vigil.xml` on the flash drive, for example from the Unraid terminal:
   ```sh
   curl -fsSL -o /boot/config/plugins/dockerMan/templates-user/my-vigil.xml https://raw.githubusercontent.com/vitafortis/vigil/main/unraid/vigil.xml
   ```
2. **Docker → Add Container**, pick **vigil** under *Template*, check the port (3080) and the appdata path (`/mnt/user/appdata/vigil`), and **Apply**.

Set **TZ** in the template if maintenance windows should follow your local time.

## Back up

Everything is in the data volume (`/data`): the database `vigil.db` and `secret.key`, the key that encrypts API keys and notification secrets. Back up both, or set `VIGIL_SECRET_KEY` and keep that safe instead. Without the key, stored API keys and channel secrets can't be read, and you'd enter them again.

## Update

```sh
docker compose pull && docker compose up -d
```

Your monitors, history and settings stay in the data volume.
