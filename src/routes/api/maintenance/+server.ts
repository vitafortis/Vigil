import { json } from '@sveltejs/kit';
import { body, handler, requireEditor } from '#lib/server/http.ts';
import { parseMaintenance } from '#lib/server/input.ts';
import { logActivity, saveMaintenance } from '#lib/server/store.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = handler(async ({ request, locals }) => {
	requireEditor(locals);
	const w = saveMaintenance({ ...parseMaintenance(await body(request)), createdBy: locals.user?.email ?? null });
	logActivity('maintenance.add', { actor: locals.user?.email, target: w.title });
	return json({ maintenance: w });
});
