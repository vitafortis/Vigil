import { listMonitors, listSources } from '#lib/server/store.ts';
import { maintenanceView } from '#lib/server/views.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = () => {
	const monitors = listMonitors().filter((m) => !m.goneAt);
	return {
		windows: maintenanceView(),
		monitors: monitors.map((m) => ({ id: m.id, name: m.name, kind: m.kind })),
		sources: listSources().map((s) => ({ id: s.id, name: s.name })),
		tags: [...new Set(monitors.flatMap((m) => m.tags))].sort()
	};
};
