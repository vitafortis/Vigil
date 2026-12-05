import { heartbeat } from '#lib/server/engine.ts';
import { getSettings } from '#lib/server/store.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals }) => ({
	settings: getSettings(),
	heartbeat: { ...heartbeat },
	me: locals.user && locals.user.id !== 'open' ? { id: locals.user.id, name: locals.user.name, email: locals.user.email, hasPassword: locals.user.hasPassword, source: locals.user.source } : null,
	origin: locals.origin,
	tz: Intl.DateTimeFormat().resolvedOptions().timeZone
});
