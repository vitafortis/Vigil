import { json } from '@sveltejs/kit';
import { BadRequest, body, handler, NotFound, requireEditor } from '#lib/server/http.ts';
import { parseStatusPage } from '#lib/server/input.ts';
import { deleteStatusPage, getStatusPage, logActivity, saveStatusPage, statusPageBySlug } from '#lib/server/store.ts';
import type { RequestHandler } from './$types';

export const PUT: RequestHandler = handler(async ({ params, request, locals }) => {
	requireEditor(locals);
	if (!getStatusPage(params.id)) throw new NotFound('No such status page');
	const input = parseStatusPage(await body(request));
	const clash = statusPageBySlug(input.slug);
	if (clash && clash.id !== params.id) throw new BadRequest(`/status/${input.slug} is taken`);
	const p = saveStatusPage({ ...input, id: params.id });
	logActivity('status-page.update', { actor: locals.user?.email, target: p.title });
	return json({ page: p });
});

export const DELETE: RequestHandler = handler(({ params, locals }) => {
	requireEditor(locals);
	const p = getStatusPage(params.id);
	if (!p) throw new NotFound('No such status page');
	deleteStatusPage(p.id);
	logActivity('status-page.remove', { actor: locals.user?.email, target: p.title });
	return json({ ok: true });
});
