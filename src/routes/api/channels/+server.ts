import { json } from '@sveltejs/kit';
import { body, handler, requireAdmin } from '#lib/server/http.ts';
import { parseChannel } from '#lib/server/input.ts';
import { createChannel, logActivity } from '#lib/server/store.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = handler(async ({ request, locals }) => {
	requireAdmin(locals);
	const c = createChannel(parseChannel(await body(request)));
	logActivity('channel.add', { actor: locals.user?.email, target: c.name, detail: c.kind });
	return json({ channel: c });
});
