import { json } from '@sveltejs/kit';
import { body, handler, requireAdmin } from '#lib/server/http.ts';
import { parseSettings } from '#lib/server/input.ts';
import { getSettings, logActivity, saveSettings } from '#lib/server/store.ts';
import type { RequestHandler } from './$types';

export const PUT: RequestHandler = handler(async ({ request, locals }) => {
	requireAdmin(locals);
	const s = parseSettings(await body(request), getSettings());
	saveSettings(s);
	logActivity('settings.update', { actor: locals.user?.email });
	return json({ settings: s });
});
