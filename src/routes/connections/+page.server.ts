import { isSyncing } from '#lib/server/sources/sync.ts';
import { getMonitor, listSources } from '#lib/server/store.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = () => ({
	sources: listSources().map((s) => ({ ...s, syncing: isSyncing(s.id), monitor: s.monitorId ? (getMonitor(s.monitorId) ?? null) : null }))
});
