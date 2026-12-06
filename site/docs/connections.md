# Pangolin and Arcane

A connection lets Vigil ask Pangolin or Arcane what you run. Add one under **Connections → Add connection**, then **Test** before saving. Saving syncs it straight away.

## Pangolin

Vigil reads Pangolin's **Integration API**, which Pangolin Cloud and self-hosted Pangolin both have.

1. In Pangolin, open the organization, **API Keys → Generate API Key**. Give it these permissions: **List Resources**, **List Targets** and **List Sites**. Nothing else: Vigil only reads.
2. In Vigil:
   - **API address**: `https://api.pangolin.net/v1` for Pangolin Cloud. Self-hosted Pangolin serves it on its integration API port, under `/v1`. You may need to turn the integration API on in Pangolin's config first.
   - **Organization ID**: the part after the domain in Pangolin's dashboard address, `/<org-id>/settings`.
   - **API key**: the whole key, `<id>.<secret>`.

What it finds:

- **Sites** (Newt or WireGuard tunnels): down when Pangolin says the site is offline. Local sites have no tunnel and aren't listed.
- **Resources**: each enabled one. A resource is down when:
  - its targets' **health checks** say unhealthy;
  - its site is offline;
  - or, with **Also check each address from here** on (the default), when its public address doesn't answer as it should.

To check a health endpoint instead of the resource's root, edit the resource and set a **Health path** such as `/health` or `/api/status?full=1`. It belongs to you: syncs keep the address current and leave the path alone. The headers, status codes, keyword and JSON options under **HTTP options** apply to that request too.

### Resources behind Pangolin's sign-in

A resource behind Pangolin SSO answers anonymous visitors with a sign-in page. So with the address check alone, Vigil sees that *Pangolin* is up, not the app. For that:

- **Turn on health checks for the targets** in Pangolin (the resource's target settings). Pangolin then checks the app itself and tells Vigil. This is the best option.
- Or add a resource **rule** in Pangolin that lets a health path through without signing in, such as `PATH /health → Allow`. Then set that path as the resource's **Health path** in Vigil.

By default, `200-399,401,403` count as up for resources, and redirects aren't followed. A sign-in redirect therefore counts as up, while `502`, `503` and `504` (Pangolin can't reach the target) count as down. You can change this per connection or per resource.

## Arcane

Vigil needs **Arcane 3.0 or newer**. Arcane 3.0 moved its API to `/api/agents`.

1. In Arcane, **Settings → API Keys → Create API Key**. The key starts with `arc_`.
2. In Vigil, enter the address you open Arcane at (`http://192.168.1.20:3552`) and the key. **Test** lists the environments. Tick the ones to watch; if you tick none, all of them are watched.

What it finds:

- **Environments** (the Docker hosts Arcane manages, including its own): down when Arcane says one is offline.
- **Containers** on each: down when one is stopped, restarting or paused, or (unless you turn it off for that container) when its Docker healthcheck says unhealthy. Containers are matched by name, so a container that's recreated, for example by `docker compose up` or an image update, keeps its history.
- **Compose projects** of two or more containers (by the `com.docker.compose.project` label Compose sets). See below.
- **Groups** you define, for containers that aren't in one compose project. See [Grouping containers](#grouping-containers).

### Compose projects

A project's monitor sums up its containers:

| Status | When |
|---|---|
| **Up** | None of its containers is down. One that's only failing still counts as up. |
| **Partial** | Some are down and some are up: *2 of 4 up · down: immich-ml, redis*. |
| **Down** | All of them are down. |

Paused containers, ones in maintenance and ignored ones don't count. A project is checked again as soon as one of its containers changes, and each container waits out its own *Down after* first.

On the Monitors page, containers fold under their project. A project opens by itself while something in it is wrong. When a container goes down, you get **one alert about the project** (*immich is partly down*) instead of one per container, and one recovery when it's all back. Partial counts as up for uptime; the check bars show it in orange. A project can go on a status page, which is often friendlier than listing its containers.

To leave projects out:

- **Ignore** a project to ignore it and all its containers, including ones added to it later. **Resume** brings them back.
- Add `project:name` to **Skip these names** to keep a project from being discovered at all. Wildcards work: `project:test-*`. Other patterns only match container names.
- `vigil.ignore=true` on a service still leaves out just that container.

Watching a project watches containers added to it later too, even when **Watch new things right away** is off.

### Grouping containers

Some containers come and go under a new name each time, like one per job, task or agent session. Without a group, each one turns up as new, then lingers as *no longer listed*. A **group** folds them into one row that works like a compose project: up, partial or down, one alert, and a new member is watched when its group is.

Add groups in the Arcane connection's settings, under **Group containers**. Each has a name and one or more patterns:

| Pattern | Matches |
|---|---|
| `orbital-*` | container names, with `*` and `?` wildcards |
| `image:ghcr.io/me/worker*` | the image, with or without its tag |
| `label:role=worker` | a label with that value (wildcards work); `label:role` for any value |

The first group that matches wins, and a group takes precedence over a container's compose project. A group exists from its first member and stays when it's empty, so the next one joins it. Tick **Forget a container once it's gone** for containers that never come back: their monitor and its history are deleted when they disappear, instead of being kept under *no longer listed*.

A container can also name its group with a `vigil.group=name` label, which takes precedence over every pattern.

For example, Orbital starts a container for each Claude Code session. A group called *Orbital sessions* matching `image:ghcr.io/vitafortis/orbital-session*`, with **Forget** ticked, shows every session in one row and drops each one when it ends.

Labels on a container:

| Label | Effect |
|---|---|
| `vigil.ignore=true` | Not watched, not listed. Not counted in its compose project. |
| `vigil.tags=media,critical` | Tags for filters, notification rules and maintenance windows. |
| `vigil.group=batch` | Puts it in the group called *batch*, like a [grouping rule](#grouping-containers). |

## How things are linked

At every sync, Vigil works out what each monitor depends on:

- A **container** depends on its **environment**, and the environment on the **Arcane connection** itself.
- A **Pangolin resource** depends on its **site**, and on the **container** its target points at. A target matches a container in either of these ways:
  - its host is the container's name, compose service, network alias or IP address. This is the usual case when Newt runs in the same Docker network.
  - its host is an IP address and exactly one container publishes its port.
- A **site** depends on the **Pangolin connection**.

So if the server running Arcane and Newt goes down, you get one message: the Arcane connection and the Newt site are down, and every container and resource behind them is listed as affected. The [notifications](notifications.html) page has an example.

Your own monitors can depend on anything. Pick it in the monitor's **Depends on**.

## New things and gone things

- **Watch new things right away** (on by default): what appears in Pangolin or Arcane is watched at the next sync. If you turn it off, new things wait on the Monitors page until someone clicks **Watch** or **Ignore**.
- **Ignore** a discovered monitor to stop watching it. It stays ignored at later syncs. Find ignored monitors with the *Ignored* status filter.
- When something disappears from Pangolin or Arcane, its monitor is listed as **no longer listed** (with its history), for you to delete, one at a time or with **Delete all**. Members of a [group](#grouping-containers) with **Forget** ticked are deleted as soon as they disappear.
- **Skip these names** (`*-backup`, `watchtower`) keeps things from being discovered at all.
