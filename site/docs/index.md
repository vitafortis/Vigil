# Introduction

Vigil is self-hosted uptime monitoring for a homelab or a small team. Like Uptime Kuma, it checks websites, ports, hosts and DNS names and tells you when one goes down. Unlike it, it doesn't wait for you to add each thing: it asks [Pangolin and Arcane](connections.html) what you run and watches all of it, and it knows what depends on what, so one outage is one alert.

## How it fits together

```
Arcane connection ── environment (a Docker host) ── container
                                                        ▲
Pangolin connection ── site (Newt tunnel) ── resource ──┘  (its target points at the container)

Your own monitors: HTTP · TCP · ping · DNS   (each can depend on any other)
```

- A **connection** is Pangolin or Arcane, reached with an API key. Vigil asks it what exists every minute (by default), and keeps one **monitor** per thing.
- Every monitor is **up**, **failing** (a check failed, not yet enough in a row), **down**, in **maintenance**, **paused**, or **unknown** (can't tell, often because something it depends on is down).
- When something goes down and things depending on it go with it, they're listed under it as **affected** and send nothing of their own.

## What's in the box

- **Discovery** of Pangolin resources and sites, and Arcane environments and containers, kept in step as they come and go.
- **Checks you add**: HTTP(S) with keywords, JSON values, status codes and certificate warnings; TCP; ping; DNS.
- **Notifications** to [a dozen services](notifications.html), with rules for which alerts go where, grouping, reminders and recoveries.
- **Maintenance windows**, once or repeating, that keep planned work quiet.
- **Charts and uptime**: every check for 30 days, hourly summaries for a year, uptime over 24 hours to 90 days.
- **[Status pages](status-pages.html)** for the people who use your services.
- **Sign-in** with a password, OpenID Connect or your reverse proxy, and admin, member and viewer roles.

## Where to go next

- [Install](install.html) it, ideally somewhere other than the machines it watches.
- [Connect Pangolin and Arcane](connections.html).
- Set up [notifications](notifications.html), then read [Monitors and alerts](monitors.html) for how and when it decides something is down.
