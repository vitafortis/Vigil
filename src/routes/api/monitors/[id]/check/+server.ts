import { json } from '@sveltejs/kit';
import { runCheck } from '#lib/server/checks/index.ts';
import { record } from '#lib/server/engine.ts';
import { handler, NotFound, requireEditor } from '#lib/server/http.ts';
import { syncSource } from '#lib/server/sources/sync.ts';
import { getMonitor } from '#lib/server/store.ts';
import { activeWindowsFor } from '#lib/server/views.ts';
import type { RequestHandler } from './$types';

/** Checks now (a discovered monitor asks its connection first), and records it like any check. */
export const POST: RequestHandler = handler(async ({ params, locals }) => {
	requireEditor(locals);
	const m = getMonitor(params.id);
	if (!m) throw new NotFound('No such monitor');
	if (m.sourceId) await syncSource(m.sourceId);
	const r = await runCheck(getMonitor(m.id) ?? m);
	const cur = getMonitor(m.id);
	if (cur?.enabled) record(cur, r, activeWindowsFor(cur).length > 0);
	return json({ result: r, monitor: getMonitor(m.id) });
});
