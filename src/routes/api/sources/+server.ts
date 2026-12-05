import { json } from '@sveltejs/kit';
import { BadRequest, body, handler, requireAdmin } from '#lib/server/http.ts';
import { parseSource } from '#lib/server/input.ts';
import { syncSource } from '#lib/server/sources/sync.ts';
import { createSource, logActivity } from '#lib/server/store.ts';
import type { RequestHandler } from './$types';

/** Adds a Pangolin or Arcane connection, and syncs it straight away. */
export const POST: RequestHandler = handler(async ({ request, locals }) => {
	requireAdmin(locals);
	const input = parseSource(await body(request));
	if (!input.apiKey) throw new BadRequest('An API key is required');
	const source = createSource({ ...input, apiKey: input.apiKey });
	logActivity('connection.add', { actor: locals.user?.email, target: source.name, detail: source.kind });
	const result = await syncSource(source.id);
	return json({ source, result });
});
