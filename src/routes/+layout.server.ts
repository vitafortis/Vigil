import type { LayoutServerLoad } from './$types';
import { isSyncing } from '#lib/server/sources/sync.ts';
import { listMonitors, listSources } from '#lib/server/store.ts';
import type { Viewer } from '#lib/types.ts';

export const load: LayoutServerLoad = ({ locals }) => {
	const user = locals.user;
	const signedIn = locals.auth === 'authenticated' || locals.auth === 'disabled';
	const viewer: Viewer | null = user && signedIn ? { id: user.id, email: user.email, name: user.name, role: user.role } : null;
	if (!viewer) return { auth: locals.auth, version: __APP_VERSION__, viewer, sources: [], counts: { down: 0, total: 0, waiting: 0 } };
	const monitors = listMonitors().filter((m) => !m.goneAt);
	return {
		auth: locals.auth,
		version: __APP_VERSION__,
		viewer,
		sources: listSources().map((s) => ({ ...s, syncing: isSyncing(s.id) })),
		counts: {
			down: monitors.filter((m) => m.enabled && m.status === 'down' && !m.causeId).length,
			total: monitors.filter((m) => m.enabled).length,
			waiting: monitors.filter((m) => m.discovered && !m.enabled && !m.ignored).length
		}
	};
};
