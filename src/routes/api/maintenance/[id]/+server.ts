import { json } from '@sveltejs/kit';
import { body, handler, NotFound, requireEditor } from '#lib/server/http.ts';
import { parseMaintenance } from '#lib/server/input.ts';
import { deleteMaintenance, getMaintenance, logActivity, saveMaintenance } from '#lib/server/store.ts';
import type { RequestHandler } from './$types';

/** `{ enabled }` alone turns it on or off (ends one early); anything else is the full window. */
export const PUT: RequestHandler = handler(async ({ params, request, locals }) => {
	requireEditor(locals);
	const w = getMaintenance(params.id);
	if (!w) throw new NotFound('No such maintenance window');
	const b = await body(request);
	const next = Object.keys(b).length === 1 && typeof b.enabled === 'boolean' ? { ...w, enabled: b.enabled } : { ...parseMaintenance(b), id: w.id, createdBy: w.createdBy };
	const saved = saveMaintenance(next);
	logActivity('maintenance.update', { actor: locals.user?.email, target: saved.title });
	return json({ maintenance: saved });
});

export const DELETE: RequestHandler = handler(({ params, locals }) => {
	requireEditor(locals);
	const w = getMaintenance(params.id);
	if (!w) throw new NotFound('No such maintenance window');
	deleteMaintenance(w.id);
	logActivity('maintenance.remove', { actor: locals.user?.email, target: w.title });
	return json({ ok: true });
});
