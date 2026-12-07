# Notifications

Add channels under **Notifications → Add channel**. **Send a test** before saving. Secrets (tokens, passwords, Apprise URLs) are stored encrypted and never shown again; leave them blank when editing to keep them. Slack, Discord and Teams webhook URLs are ordinary settings you can see and edit.

## Channels

| Service | What you need |
|---|---|
| **Slack** | An incoming webhook URL (Slack → Apps → Incoming Webhooks). |
| **Discord** | A channel webhook URL (channel settings → Integrations → Webhooks). |
| **Microsoft Teams** | A Workflows webhook URL ("Post to a channel when a webhook request is received"). |
| **Email** | Any SMTP server: host, port, STARTTLS / TLS / none, username and password, from, and one or more recipients. Email-to-SMS gateway addresses work as recipients. |
| **SMS (Twilio)** | Account SID, auth token, a number or Messaging Service SID to send from, and the numbers to text (`+15551234567`). |
| **ntfy** | Server (default `https://ntfy.sh`) and topic; an access token or `user:password` if the topic is protected. |
| **Gotify** | Server and an application token. |
| **Telegram** | A bot token (@BotFather) and the chat ID. |
| **Pushover** | Your user key and an application token. |
| **Matrix** | Homeserver, room ID (`!abc:example.org`) and a bot's access token. |
| **Apprise** | An Apprise API server, and notification URLs or a saved configuration's key. It reaches 100+ more services. |
| **Webhook** | A URL that gets a JSON POST (or PUT), optional headers and authorization, and an optional body template. |

The default webhook body:

```json
{
  "title": "🔴 Vigil: 2 down",
  "level": "down",
  "text": "…",
  "alerts": [
    { "kind": "down", "monitor": { "id": "…", "name": "Arcane", "kind": "connection" },
      "message": "Couldn't reach arcane.lan: ECONNREFUSED", "durationS": null,
      "affected": ["jellyfin", "sonarr", "Jellyfin"] }
  ]
}
```

A template replaces it: JSON with `{{title}}`, `{{text}}`, `{{name}}`, `{{status}}`, `{{message}}`, `{{url}}`, `{{level}}` inside strings.

## Where alerts go

1. A monitor can pick **its own channels** (in Edit). Then only those get its alerts.
2. Otherwise, every **default** channel gets it, plus the channels of every **rule** that matches.
3. A rule set to **only these channels** replaces the defaults for the monitors it matches.

A rule matches on any mix of:

- connections;
- monitor kinds;
- tags;
- name patterns (`jelly*`).

Leave a part empty to match anything. Some examples:

- *Text me only for what's critical*: make Twilio not a default channel, and add a rule *tagged critical → SMS*.
- *Public sites to the team Slack*: a rule *kind Pangolin resource → Slack*.
- *Keep the noisy ones out of my phone*: a rule *tagged noisy → only Email*.

The monitor page lists which channels its alerts go to.

## Reminders

While something stays down, Vigil reminds you: every 4 hours unless you change **Settings → Remind while down**. A rule can set its own reminder for the monitors it matches, so the default can be quiet while what matters is loud:

- Settings: remind every **60** minutes.
- A rule *tagged critical → remind every 5 minutes*.
- A rule *tagged important → remind every 15 minutes*.

A rule can set a reminder without adding channels. When several rules match, the most frequent reminder wins (0, never, only when every matching rule says so). A monitor's own **Remind** setting wins over rules. The monitor page shows how often it will remind.

## One message per outage

Suppose the server running Arcane and Newt goes down. Vigil's message looks like this:

```
🔴 Vigil: 2 down
🔴 Arcane is down
  Couldn't reach 192.168.1.20: ECONNREFUSED · http://192.168.1.20:3552
  Also affected (14): jellyfin, sonarr, radarr, immich-server, …
🔴 hp-server is down
  hp-server is offline in Pangolin
  Also affected (6): Jellyfin, Photos, Vault, …
```

When it's back, one message says both are back up, with how long they were down.
