import { json } from '@sveltejs/kit';
import { body, handler, requireAdmin } from '#lib/server/http.ts';
import { parseRule } from '#lib/server/input.ts';
import { logActivity, saveRule } from '#lib/server/store.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = handler(async ({ request, locals }) => {
	requireAdmin(locals);
	const r = saveRule(parseRule(await body(request)));
	logActivity('rule.add', { actor: locals.user?.email, target: r.name });
	return json({ rule: r });
});
