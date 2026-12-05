import { json } from '@sveltejs/kit';
import { body, handler, NotFound, requireAdmin } from '#lib/server/http.ts';
import { parseRule } from '#lib/server/input.ts';
import { deleteRule, getRule, logActivity, saveRule } from '#lib/server/store.ts';
import type { RequestHandler } from './$types';

export const PUT: RequestHandler = handler(async ({ params, request, locals }) => {
	requireAdmin(locals);
	if (!getRule(params.id)) throw new NotFound('No such rule');
	const r = saveRule({ ...parseRule(await body(request)), id: params.id });
	logActivity('rule.update', { actor: locals.user?.email, target: r.name });
	return json({ rule: r });
});

export const DELETE: RequestHandler = handler(({ params, locals }) => {
	requireAdmin(locals);
	const r = getRule(params.id);
	if (!r) throw new NotFound('No such rule');
	deleteRule(r.id);
	logActivity('rule.remove', { actor: locals.user?.email, target: r.name });
	return json({ ok: true });
});
