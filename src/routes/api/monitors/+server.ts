import { json } from '@sveltejs/kit';
import { checkSoon } from '#lib/server/engine.ts';
import { body, handler, requireEditor } from '#lib/server/http.ts';
import { parseMonitor } from '#lib/server/input.ts';
import { createMonitor, getSettings, listMonitors, logActivity } from '#lib/server/store.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = handler(async ({ request, locals }) => {
	requireEditor(locals);
	const m = createMonitor(parseMonitor(await body(request), getSettings()));
	checkSoon(m.id);
	logActivity('monitor.add', { actor: locals.user?.email, target: m.name, detail: m.kind });
	return json({ monitor: m });
});

/** Every monitor, for the command palette and pickers. */
export const GET: RequestHandler = handler(() => json({ monitors: listMonitors() }));
