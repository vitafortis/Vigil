/** Watching, pausing and ignoring monitors; a compose project's ignore covers its containers. */
import { projectMembers } from '#lib/monitors.ts';
import type { Monitor } from '#lib/types.ts';
import { checkSoon, forget } from './engine.ts';
import { saveMonitorState, sourceMonitors, updateMonitor } from './store.ts';

export function setWatching(m: Monitor, enabled: boolean, ignored: boolean) {
	updateMonitor(m.id, { enabled, ignored });
	saveMonitorState(m.id, { status: enabled ? 'unknown' : 'paused', statusSince: new Date().toISOString(), causeId: null, lastCheckAt: m.lastCheckAt, lastLatencyMs: m.lastLatencyMs, lastMessage: m.lastMessage, failures: 0 });
	if (enabled) checkSoon(m.id);
	else forget(m.id);
	// Ignoring a project ignores its containers; watching it again brings back the ignored ones.
	if (m.kind === 'arcane-project' && m.sourceId && (ignored || m.ignored)) {
		for (const c of projectMembers(m, sourceMonitors(m.sourceId))) if (c.ignored !== ignored) setWatching(c, enabled, ignored);
	}
}
