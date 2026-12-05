/** What pages show, assembled from the store. */
import type { Maintenance, MonitorSummary } from '#lib/types.ts';
import { activeRange, covers, nextStart } from '#lib/maintenance.ts';
import { listMaintenance, listMonitors, recentBeatsAll, uptimeFor } from './store.ts';

export function monitorSummaries(beats = 40): MonitorSummary[] {
	const monitors = listMonitors();
	const recent = recentBeatsAll(beats);
	const uptime = uptimeFor(monitors.map((m) => m.id));
	return monitors.map((m) => ({ ...m, beats: recent.get(m.id) ?? [], uptime24h: uptime.get(m.id)?.h24 ?? null }));
}

export function maintenanceView(): Maintenance[] {
	const now = Date.now();
	return listMaintenance().map((w) => {
		const ns = nextStart(w, now);
		return { ...w, active: activeRange(w, now) !== null, nextStart: ns ? new Date(ns).toISOString() : null };
	});
}

/** The windows on now that cover a monitor. */
export function activeWindowsFor(m: { id: string; tags: string[]; sourceId: string | null }): Maintenance[] {
	return maintenanceView().filter((w) => w.active && covers(w, m));
}
