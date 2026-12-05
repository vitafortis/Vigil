import { getSettings, listChannels, listMonitors, listRules, listSources } from '#lib/server/store.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = () => ({
	channels: listChannels(),
	rules: listRules(),
	sources: listSources().map((s) => ({ id: s.id, name: s.name })),
	tags: [...new Set(listMonitors().flatMap((m) => m.tags))].sort(),
	settings: getSettings()
});
