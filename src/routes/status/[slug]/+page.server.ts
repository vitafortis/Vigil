import { error } from '@sveltejs/kit';
import { covers } from '#lib/maintenance.ts';
import { dailySince, getMonitor, recentEvents, statusPageBySlug } from '#lib/server/store.ts';
import { maintenanceView } from '#lib/server/views.ts';
import type { MonitorStatus } from '#lib/types.ts';
import type { PageServerLoad } from './$types';

const DAY = 86400_000;

/**
 * A public page: only the monitors it lists, and only their name, status, daily uptime and (if
 * the page says so) response time. Never addresses, messages, or anything else in Vigil.
 */
export const load: PageServerLoad = ({ params, setHeaders }) => {
	const p = statusPageBySlug(params.slug);
	if (!p || !p.published) error(404, 'No such status page');
	setHeaders({ 'cache-control': 'public, max-age=30' });
	const ids = [...new Set(p.groups.flatMap((g) => g.monitorIds))];
	const monitors = new Map(ids.map((id) => [id, getMonitor(id)]).filter((e): e is [string, NonNullable<ReturnType<typeof getMonitor>>] => !!e[1]));
	const since = Math.floor(Date.now() / DAY) * DAY - 89 * DAY;
	const days = dailySince([...monitors.keys()], since);
	const windows = maintenanceView().filter((w) => w.enabled && (w.active || (w.nextStart && Date.parse(w.nextStart) - Date.now() < 7 * DAY)));
	// What visitors see: pending isn't down yet, paused and unknown say nothing.
	const shown = (s: MonitorStatus): 'up' | 'down' | 'partial' | 'maintenance' | 'unknown' =>
		s === 'pending' ? 'up' : s === 'down' || s === 'partial' || s === 'maintenance' || s === 'up' ? s : 'unknown';
	const groups = p.groups.map((g) => ({
		name: g.name,
		monitors: g.monitorIds
			.map((id) => monitors.get(id))
			.filter((m) => !!m)
			.map((m) => {
				const d = days.get(m.id) ?? [];
				const up = d.reduce((a, x) => a + x.up, 0);
				const total = d.reduce((a, x) => a + x.up + x.down, 0);
				return {
					id: m.id,
					name: m.name,
					status: shown(m.status),
					uptime: total ? up / total : null,
					days: d.map((x) => ({ day: x.day, share: x.up + x.down ? x.up / (x.up + x.down) : null })),
					latencyMs: p.showDetails && m.status === 'up' ? m.lastLatencyMs : null
				};
			})
	}));
	const all = groups.flatMap((g) => g.monitors);
	return {
		page: { title: p.title, description: p.description },
		groups,
		since,
		overall: (all.some((m) => m.status === 'down' || m.status === 'partial') ? (all.every((m) => m.status === 'down') ? 'major' : 'partial') : all.some((m) => m.status === 'maintenance') ? 'maintenance' : 'ok') as 'ok' | 'partial' | 'major' | 'maintenance',
		maintenance: windows
			.filter((w) => [...monitors.values()].some((m) => covers(w, m)))
			.map((w) => ({ title: w.title, active: w.active, nextStart: w.nextStart, end: w.end })),
		incidents: recentEvents(20, { monitorIds: [...monitors.keys()], since: new Date(Date.now() - 14 * DAY).toISOString() })
			.filter((e) => e.to === 'down' || e.to === 'partial' || (e.to === 'up' && (e.from === 'down' || e.from === 'partial')))
			.map((e) => ({ id: e.id, name: monitors.get(e.monitorId)?.name ?? '', to: e.to, at: e.at, durationS: e.durationS })),
		updatedAt: new Date().toISOString()
	};
};
