#!/bin/sh
# Runs as root just long enough to give the "node" user the data folder; server.js then
# switches to that user (VIGIL_RUN_AS) before it loads anything.
set -e

if [ "$(id -u)" = 0 ]; then
	# Bind-mounted folders (Unraid's appdata) arrive owned by whoever created them on the host.
	dir="${VIGIL_DATA_DIR:-/data}"
	mkdir -p "$dir"
	[ "$(stat -c %u "$dir")" = 1000 ] || chown -R 1000:1000 "$dir"
fi

exec "$@"
