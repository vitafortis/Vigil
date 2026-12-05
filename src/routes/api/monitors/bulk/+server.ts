import { json } from '@sveltejs/kit';
import { checkSoon, forget } from '#lib/server/engine.ts';
import { body, handler, list, oneOf, requireEditor } from '#lib/server/http.ts';
import { deleteMonitor, getMonitor, logActivity, saveMonitorState, updateMonitor } from '#lib/server/store.ts';
import type { RequestHandler } from './$types';

/** The same change to many monitors: monitor (accept/resume), pause, ignore, delete (manual or gone ones), tag. */
export const POST: RequestHandler = handler(async ({ request, locals }) => {
	requireEditor(locals);
	const b = await body(request);
	const action = oneOf(b, 'action', ['monitor', 'pause', 'ignore', 'delete', 'tag', 'untag'] as const, 'monitor');
	const tag = typeof b.tag === 'string' ? b.tag.trim().toLowerCase().replace(/\s+/g, '-') : '';
	let n = 0;
	for (const id of list(b, 'ids')) {
		const m = getMonitor(id);
		if (!m) continue;
		if (action === 'delete') {
			if (m.discovered && !m.goneAt) continue;
			deleteMonitor(m.id);
			forget(m.id);
		} else if (action === 'tag' || action === 'untag') {
			if (!tag) continue;
			updateMonitor(m.id, { tags: action === 'tag' ? [...new Set([...m.tags, tag])] : m.tags.filter((t) => t !== tag) });
		} else {
			const enabled = action === 'monitor';
			updateMonitor(m.id, { enabled, ignored: action === 'ignore' });
			saveMonitorState(m.id, { status: enabled ? 'unknown' : 'paused', statusSince: new Date().toISOString(), causeId: null, lastCheckAt: m.lastCheckAt, lastLatencyMs: m.lastLatencyMs, lastMessage: m.lastMessage, failures: 0 });
			if (enabled) checkSoon(m.id);
			else forget(m.id);
		}
		n++;
	}
	logActivity(`monitors.${action}`, { actor: locals.user?.email, detail: `${n} monitors${tag ? ` · ${tag}` : ''}` });
	return json({ changed: n });
});
