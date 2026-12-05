import { getSettings, listMonitors, listStatusPages } from '#lib/server/store.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals }) => ({
	pages: listStatusPages(),
	monitors: listMonitors().filter((m) => !m.goneAt && !m.ignored).map((m) => ({ id: m.id, name: m.name, kind: m.kind })),
	base: getSettings().publicUrl || locals.origin
});
