import { json } from '@sveltejs/kit';
import { handler, NotFound, requireAdmin } from '#lib/server/http.ts';
import { syncSource } from '#lib/server/sources/sync.ts';
import { getSource } from '#lib/server/store.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = handler(async ({ params, locals }) => {
	requireAdmin(locals);
	if (!getSource(params.id)) throw new NotFound('No such connection');
	return json({ result: await syncSource(params.id) });
});
