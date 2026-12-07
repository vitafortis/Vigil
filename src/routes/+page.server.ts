import { getSettings, listChannels, listRules, listSources } from '#lib/server/store.ts';
import { maintenanceView, monitorSummaries } from '#lib/server/views.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = () => {
	const s = getSettings();
	return {
		monitors: monitorSummaries(),
		sources: listSources().map((x) => ({ id: x.id, name: x.name, kind: x.kind })),
		channels: listChannels().map((c) => ({ id: c.id, name: c.name, kind: c.kind, isDefault: c.isDefault })),
		maintenance: maintenanceView().filter((w) => w.active),
		defaults: { intervalS: s.intervalS, retries: s.retries, timeoutS: s.timeoutS, reminderMin: s.reminderMin, rules: listRules() }
	};
};
