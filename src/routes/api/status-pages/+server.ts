import { json } from '@sveltejs/kit';
import { BadRequest, body, handler, requireEditor } from '#lib/server/http.ts';
import { parseStatusPage } from '#lib/server/input.ts';
import { logActivity, saveStatusPage, statusPageBySlug } from '#lib/server/store.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = handler(async ({ request, locals }) => {
	requireEditor(locals);
	const input = parseStatusPage(await body(request));
	if (statusPageBySlug(input.slug)) throw new BadRequest(`/status/${input.slug} is taken`);
	const p = saveStatusPage(input);
	logActivity('status-page.add', { actor: locals.user?.email, target: p.title });
	return json({ page: p });
});
