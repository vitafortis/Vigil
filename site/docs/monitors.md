# Monitors and alerts

## Kinds

| Kind | Down when |
|---|---|
| **HTTP(S)** | No answer in time, a status code that isn't accepted (default `200-399`), the keyword is missing (or, inverted, present), or a JSON value is wrong. Follows up to 5 redirects. |
| **TCP port** | The port doesn't accept a connection. |
| **Ping** | No ICMP reply. |
| **DNS** | The name has no record of the type, or none of the answers contains the expected value. Ask a specific resolver if you like. |
| **Pangolin resource** | See [Pangolin and Arcane](connections.html#pangolin). |
| **Pangolin site** | Pangolin says it's offline. |
| **Arcane environment** | Arcane says it's offline. |
| **Container** | Stopped, restarting, paused, or unhealthy. |
| **Connection** | Vigil can't reach Pangolin's or Arcane's API, or the key is refused. |

Add your own under **Monitors → Add monitor**, and **Try it** before saving. HTTP monitors also read the TLS certificate and warn before it expires (14 days by default, then at 7, 3 and 1).

To change several at once, tick them on the Monitors page: **Select all** above the list picks everything the filters show, and shift-click picks a range. Then pause, resume, tag, ignore or delete them together. New things from your connections have **Watch all** and **Ignore all**, and the ones no longer listed have **Delete all**.

## When is it down?

- Each monitor is checked every *interval* (60 seconds by default). Discovered monitors are checked whenever their connection syncs.
- A failed check makes it **failing**. It's **down** after *Down after* failed checks in a row (3 by default). While failing, it's rechecked every 20 seconds, so a dead service is confirmed down in about a minute.
- If something it depends on is already failing, it's down at once, and reported under that.
- One good check makes it **up** again.
- A compose project is **partial** while some of its containers are down and some up. See [Compose projects](connections.html#compose-projects).

## What gets sent

- **Down**: when a monitor is confirmed down. Vigil waits a few seconds first (Settings: *Wait before sending*, 20 by default) so a host and everything on it go out as one message. Something that's down *because* something else is down is listed under that as affected, and sends nothing of its own.
- **Partly down**: when a compose project turns partial, or a down one comes partly back. The containers that went down are named in it and send nothing of their own.
- **Reminder**: while it stays down, every 4 hours by default. Change it in Settings, with a [rule](notifications.html#reminders) (critical every 5 minutes) or per monitor; 0 turns reminders off.
- **Back up**: when something you were told was down (or partly down) recovers, with how long it was down. Channels can turn recoveries off.
- **Certificate expiring**: once at each threshold.

Something that fails and recovers within the wait sends nothing. You'll still see it in the monitor's history.

## Maintenance

**Maintenance → Plan maintenance** covers one of these:

- everything;
- everything from a connection;
- everything with a tag;
- monitors you pick.

A window runs once (from–until, or until you end it), every day, or on chosen weekdays, from a time and for a duration. Times are in the container's time zone (`TZ`). During a window, checks keep running and show as maintenance. Nothing is sent, and uptime doesn't count them.

## History

Every check is kept for 30 days, and hourly summaries for a year (both in Settings). The monitor page shows the last 90 checks, uptime over 24 hours, 7, 30 and 90 days, response time over the last hour to 90 days, and every change of status.
