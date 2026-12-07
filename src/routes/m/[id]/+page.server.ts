import { error } from '@sveltejs/kit';
import { projectMembers } from '#lib/monitors.ts';
import { channelsFor, reminderFor } from '#lib/routing.ts';
import { getMonitor, getSettings, getSource, listChannels, listMonitors, listRules, monitorEvents, recentBeats, uptimeFor } from '#lib/server/store.ts';
import { activeWindowsFor } from '#lib/server/views.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ params }) => {
	const m = getMonitor(params.id);
	if (!m) error(404, 'No such monitor');
	const all = listMonitors();
	const pick = (x: (typeof all)[number]) => ({ id: x.id, name: x.name, kind: x.kind, status: x.status, causeId: x.causeId });
	const channels = listChannels();
	const s = getSettings();
	const rules = listRules();
	return {
		monitor: m,
		beats: recentBeats(m.id, 90),
		uptime: uptimeFor([m.id]).get(m.id) ?? { h24: null, d7: null, d30: null, d90: null },
		events: monitorEvents(m.id, 30),
		source: m.sourceId ? (getSource(m.sourceId) ?? null) : null,
		dependsOn: all.filter((x) => m.dependsOn.includes(x.id)).map(pick),
		dependents: all.filter((x) => x.dependsOn.includes(m.id)).map(pick),
		containers: m.kind === 'arcane-project' ? projectMembers(m, all).map((x) => ({ ...pick(x), ignored: x.ignored })) : [],
		cause: m.causeId ? (all.find((x) => x.id === m.causeId) ?? null) : null,
		windows: activeWindowsFor(m),
		notifies: channelsFor(m, rules, channels).map((c) => ({ id: c.id, name: c.name, kind: c.kind })),
		remindMin: reminderFor(m, rules, s.reminderMin),
		monitors: all.map((x) => ({ id: x.id, name: x.name, kind: x.kind })),
		channels: channels.map((c) => ({ id: c.id, name: c.name, kind: c.kind, isDefault: c.isDefault })),
		defaults: { intervalS: s.intervalS, retries: s.retries, timeoutS: s.timeoutS, reminderMin: s.reminderMin, rules }
	};
};
