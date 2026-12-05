# Behind a reverse proxy

Vigil works on a plain `http://` LAN address. Behind a reverse proxy that terminates TLS, tell it the proxy's headers are trusted:

```yaml
environment:
  PROTOCOL_HEADER: x-forwarded-proto
  HOST_HEADER: x-forwarded-host
```

Set **Settings → Public address** (`https://vigil.example.com`) so links in notifications and the single sign-on callback use it.

## Only the status pages in public

Keep Vigil itself private (LAN, VPN, or behind your proxy's sign-in). If a status page should be public, expose only these paths:

- `/status/` (the pages)
- `/_app/` (scripts and styles)
- `/favicon.svg`

With Pangolin, add a resource for Vigil with Pangolin's sign-in on. Then add **rules** that let the paths above through: `PATH /status/*`, `/_app/*` and `/favicon.svg` → **Allow**. With Caddy, Traefik or nginx, route only those paths from the public side.

## Sign-in at the proxy

If your proxy (Authelia, Authentik, oauth2-proxy, Tailscale…) already signs people in, turn on **Settings → Sign-in & people → Reverse proxy sign-in**. Name the headers it sends (`Remote-Email`, `Remote-Name`, `Remote-Groups`) and the proxy's addresses. Headers from any other address are ignored. Make sure the proxy strips these headers from incoming requests, and that Vigil's port is reachable only through the proxy.

## Single sign-on

**Settings → Sign-in & people → Single sign-on** works with any OpenID Connect provider: Authentik, Authelia, Keycloak, Pocket ID, Zitadel, Google, Entra ID. Register Vigil as a web app with the redirect URI shown there. Rules decide who may sign in, and who is an admin, a member or a viewer:

- **Admins** do everything.
- **Members** add and change monitors, maintenance and status pages.
- **Viewers** see everything and change nothing.
