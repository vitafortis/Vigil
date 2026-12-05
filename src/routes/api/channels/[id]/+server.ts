import { json } from '@sveltejs/kit';
import { body, handler, NotFound, requireAdmin } from '#lib/server/http.ts';
import { parseChannel } from '#lib/server/input.ts';
import { deleteChannel, getChannel, logActivity, updateChannel } from '#lib/server/store.ts';
import type { RequestHandler } from './$types';

/** `{ enabled }` alone turns it on or off; anything else is the full settings. */
export const PATCH: RequestHandler = handler(async ({ params, request, locals }) => {
	requireAdmin(locals);
	const c = getChannel(params.id);
	if (!c) throw new NotFound('No such channel');
	const b = await body(request);
	if (Object.keys(b).length === 1 && typeof b.enabled === 'boolean') updateChannel(c.id, { enabled: b.enabled });
	else updateChannel(c.id, parseChannel(b, c.kind));
	logActivity('channel.update', { actor: locals.user?.email, target: c.name });
	return json({ channel: getChannel(c.id) });
});

export const DELETE: RequestHandler = handler(({ params, locals }) => {
	requireAdmin(locals);
	const c = getChannel(params.id);
	if (!c) throw new NotFound('No such channel');
	deleteChannel(c.id);
	logActivity('channel.remove', { actor: locals.user?.email, target: c.name });
	return json({ ok: true });
});
