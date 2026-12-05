# Status pages

A status page is a public page at `/status/<address>`: whether the services you pick are up, 90 days of daily uptime, planned maintenance, and the last two weeks' outages. Anyone with the link can open it without signing in.

Make one under **Status pages → New status page**. Give it a title, an address, an optional note, and groups of monitors (*Media*, *Home*…) in the order you want. Its monitors show by their names in Vigil, so name them for the people who'll read the page.

What it shows, and nothing more:

- each monitor's name, and whether it's up, partly down (a compose project with some containers down), down or in maintenance (a monitor that's only failing shows as up);
- daily uptime for 90 days;
- the last response time, if you turn on *Show response times*;
- maintenance planned within a week, by title;
- outages in the last two weeks.

It never shows addresses, error messages, connections, or monitors that aren't on the page. Status pages refresh every minute and may be embedded in an iframe (a homepage dashboard). Everything else in Vigil refuses to be framed.

To publish one to the internet while Vigil stays private, expose only `/status/` and the files it needs. See [Behind a reverse proxy](reverse-proxy.html).
