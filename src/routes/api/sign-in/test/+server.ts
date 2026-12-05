import { json } from '@sveltejs/kit';
import { body, handler, requireAdmin, str } from '#lib/server/http.ts';
import { discover } from '#lib/server/oidc.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = handler(async ({ locals, request }) => {
	requireAdmin(locals);
	const doc = await discover(str(await body(request), 'issuer', { required: true, max: 500 })!, true);
	return json({ issuer: doc.issuer });
});
