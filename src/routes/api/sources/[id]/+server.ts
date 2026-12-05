import { json } from '@sveltejs/kit';
import { body, handler, NotFound, requireAdmin } from '#lib/server/http.ts';
import { parseSource } from '#lib/server/input.ts';
import { forgetSource, syncSource } from '#lib/server/sources/sync.ts';
import { deleteSource, getSource, logActivity, updateSource } from '#lib/server/store.ts';
import type { RequestHandler } from './$types';

export const PATCH: RequestHandler = handler(async ({ params, request, locals }) => {
	requireAdmin(locals);
	const s = getSource(params.id);
	if (!s) throw new NotFound('No such connection');
	const input = parseSource(await body(request), s.kind);
	updateSource(s.id, { name: input.name, config: input.config, apiKey: input.apiKey || undefined });
	logActivity('connection.update', { actor: locals.user?.email, target: input.name });
	const result = await syncSource(s.id);
	return json({ source: getSource(s.id), result });
});

/** Removes the connection and every monitor it discovered, with their history. */
export const DELETE: RequestHandler = handler(({ params, locals }) => {
	requireAdmin(locals);
	const s = getSource(params.id);
	if (!s) throw new NotFound('No such connection');
	deleteSource(s.id);
	forgetSource(s.id);
	logActivity('connection.remove', { actor: locals.user?.email, target: s.name });
	return json({ ok: true });
});
