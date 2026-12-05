import { json } from '@sveltejs/kit';
import { checkSoon, forget } from '#lib/server/engine.ts';
import { BadRequest, body, handler, NotFound, requireEditor } from '#lib/server/http.ts';
import { parseMonitor } from '#lib/server/input.ts';
import { deleteMonitor, getMonitor, getSettings, logActivity, saveMonitorState, updateMonitor } from '#lib/server/store.ts';
import type { RequestHandler } from './$types';

/**
 * Edits a monitor. `{ enabled }` alone pauses or resumes it, `{ ignored }` ignores a discovered
 * one (or takes it back); anything else is the full settings. A discovered monitor's name and
 * address are its connection's, and dependencies are worked out at every sync.
 */
export const PATCH: RequestHandler = handler(async ({ params, request, locals }) => {
	requireEditor(locals);
	const m = getMonitor(params.id);
	if (!m) throw new NotFound('No such monitor');
	const b = await body(request);
	const keys = Object.keys(b);
	if (keys.length === 1 && (keys[0] === 'enabled' || keys[0] === 'ignored')) {
		const on = b[keys[0]] === true;
		const enabled = keys[0] === 'enabled' ? on : !on;
		updateMonitor(m.id, { enabled, ignored: keys[0] === 'ignored' ? on : false });
		saveMonitorState(m.id, { status: enabled ? 'unknown' : 'paused', statusSince: new Date().toISOString(), causeId: null, lastCheckAt: m.lastCheckAt, lastLatencyMs: m.lastLatencyMs, lastMessage: m.lastMessage, failures: 0 });
		if (enabled) checkSoon(m.id);
		else forget(m.id);
		logActivity(enabled ? 'monitor.resume' : keys[0] === 'ignored' ? 'monitor.ignore' : 'monitor.pause', { actor: locals.user?.email, target: m.name });
		return json({ monitor: getMonitor(m.id) });
	}
	const input = parseMonitor({ name: m.name, ...b }, getSettings(), m);
	if (input.dependsOn.includes(m.id)) throw new BadRequest("A monitor can't depend on itself");
	updateMonitor(m.id, {
		...(m.discovered ? {} : { name: input.name, dependsOn: input.dependsOn }),
		config: m.discovered ? { ...input.config, url: m.config.url } : input.config,
		intervalS: input.intervalS,
		retries: input.retries,
		timeoutS: input.timeoutS,
		reminderMin: input.reminderMin,
		tags: input.tags
	});
	checkSoon(m.id);
	logActivity('monitor.update', { actor: locals.user?.email, target: m.name });
	return json({ monitor: getMonitor(m.id) });
});

export const DELETE: RequestHandler = handler(({ params, locals }) => {
	requireEditor(locals);
	const m = getMonitor(params.id);
	if (!m) throw new NotFound('No such monitor');
	if (m.discovered && !m.goneAt) throw new BadRequest(`${m.name} comes from a connection and would come back at the next sync: ignore it instead`);
	deleteMonitor(m.id);
	forget(m.id);
	logActivity('monitor.remove', { actor: locals.user?.email, target: m.name });
	return json({ ok: true });
});
