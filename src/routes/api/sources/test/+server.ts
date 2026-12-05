import { json } from '@sveltejs/kit';
import { BadRequest, body, handler, requireAdmin, str } from '#lib/server/http.ts';
import { parseSource } from '#lib/server/input.ts';
import { arcaneEnvironments, testSource } from '#lib/server/sources/sync.ts';
import { getSource, getSourceKey } from '#lib/server/store.ts';
import type { RequestHandler } from './$types';

/** Tries a connection before saving (an edit without a new key uses the stored one). `environments`: Arcane's list, for picking. */
export const POST: RequestHandler = handler(async ({ request, locals }) => {
	requireAdmin(locals);
	const b = await body(request);
	const id = str(b, 'id', { max: 100 });
	const existing = id ? getSource(id) : undefined;
	const input = parseSource(b, existing?.kind);
	const key = input.apiKey || (existing ? getSourceKey(existing.id) : undefined);
	if (!key) throw new BadRequest('Enter the API key');
	const message = await testSource(input.kind, input.config.url, key, input.config.orgId);
	const environments = input.kind === 'arcane' ? await arcaneEnvironments(input.config.url, key) : [];
	return json({ message, environments });
});
