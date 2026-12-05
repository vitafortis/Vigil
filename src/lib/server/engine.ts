/**
 * The scheduler: runs every monitor's check when it's due (sooner while it's failing), turns
 * results into statuses (state.ts), keeps history, syncs connections, and drives the outbox.
 * One process, one loop: a check that hangs only holds its own slot.
 */
import type { Monitor, MonitorStatus } from '#lib/types.ts';
import { covers, isActive } from '#lib/maintenance.ts';
import { projectOf } from '#lib/monitors.ts';
import { runCheck, type CheckResult } from './checks/index.ts';
import { config } from './config.ts';
import { enqueue, flush, queuedDown, sweep } from './notify/index.ts';
import { onSynced, syncDue } from './sources/sync.ts';
import { causeOf, nextState } from './state.ts';
import { addBeat, addEvent, getMonitor, getSettings, listMaintenance, listMonitors, pruneHistory, saveMonitorCert, saveMonitorState, sourceMonitors } from './store.ts';

const CONCURRENCY = 24;
/** While failing, check again this soon (or at the interval, if shorter). */
const RETRY_S = 20;

const nextAt = new Map<string, number>();
const running = new Set<string>();
/** The last settled status before a run of failures (pending isn't one). */
const settled = new Map<string, MonitorStatus>();

export const heartbeat: { at: string | null; ok: boolean | null; message: string | null } = { at: null, ok: null, message: null };

let started = false;

export function startEngine() {
	if (started || config.checksOff) return;
	started = true;
	// Discovered monitors read their connection's latest sync: evaluate them as soon as it lands.
	onSynced((sourceId) => {
		for (const m of sourceMonitors(sourceId)) if (m.enabled && m.kind !== 'pangolin-resource') nextAt.set(m.id, 0);
	});
	setInterval(() => void tick().catch((err) => console.error('[vigil] tick:', err)), 1000).unref();
	setInterval(() => syncDue(), 5000).unref();
	setInterval(() => void flush().catch((err) => console.error('[vigil] notify:', err)), 2000).unref();
	setInterval(() => void sweep().catch((err) => console.error('[vigil] reminders:', err)), 60_000).unref();
	setInterval(() => void sendHeartbeat(), 15_000).unref();
	setInterval(() => prune(), 3600_000).unref();
	setTimeout(() => syncDue(), 500);
	prune();
}

/** Checks a monitor at the next tick (after an edit, or "Check now"). */
export function checkSoon(id: string) {
	nextAt.set(id, 0);
}

/** Forgets a deleted or paused monitor's schedule. */
export function forget(id: string) {
	nextAt.delete(id);
	settled.delete(id);
}

async function tick() {
	const now = Date.now();
	const monitors = listMonitors();
	const windows = listMaintenance().filter((w) => isActive(w, now));
	for (const m of monitors) {
		if (!m.enabled || m.goneAt || running.has(m.id)) continue;
		if (running.size >= CONCURRENCY) break;
		const due = nextAt.get(m.id) ?? firstDue(m, now);
		if (due > now) continue;
		running.add(m.id);
		const inMaintenance = windows.some((w) => covers(w, m));
		void check(m, inMaintenance).finally(() => running.delete(m.id));
	}
}

/** After a restart, pick up where the last check left off instead of checking everything at once. */
function firstDue(m: Monitor, now: number): number {
	const last = m.lastCheckAt ? Date.parse(m.lastCheckAt) : 0;
	const due = Math.min(last + m.intervalS * 1000, now + Math.random() * 5000);
	nextAt.set(m.id, due);
	return due;
}

async function check(m: Monitor, inMaintenance: boolean) {
	let r: CheckResult;
	try {
		r = await runCheck(m);
	} catch (err) {
		r = { ok: false, message: err instanceof Error ? err.message : String(err) };
	}
	// Re-read: it may have been edited, paused or deleted while the check ran.
	const cur = getMonitor(m.id);
	if (!cur || !cur.enabled) return;
	record(cur, r, inMaintenance);
}

export function record(m: Monitor, r: CheckResult, inMaintenance: boolean) {
	const now = Date.now();
	const iso = new Date(now).toISOString();
	const cause = r.ok === true ? null : causeOf(m, { get: getMonitor });
	if (m.status !== 'pending' && !settled.has(m.id)) settled.set(m.id, m.status);
	const n = nextState({ ...m, settled: settled.get(m.id) ?? 'unknown' }, r, cause, inMaintenance);
	if (n.status !== 'pending') settled.set(m.id, n.status);

	const statusSince = n.changed ? iso : (m.statusSince ?? iso);
	saveMonitorState(m.id, {
		status: n.status,
		statusSince,
		causeId: n.causeId,
		lastCheckAt: iso,
		lastLatencyMs: r.latencyMs ?? null,
		lastMessage: r.message,
		failures: n.failures
	});
	if (n.beat !== null) addBeat(m.id, { at: now, s: n.beat, ms: r.latencyMs ?? null, msg: n.beat === 1 ? null : r.message });
	if (r.cert && (!m.cert || m.cert.expiresAt !== r.cert.expiresAt || now - Date.parse(m.cert.checkedAt) > 3600_000)) saveMonitorCert(m.id, { ...r.cert, checkedAt: iso });

	if (n.changed) {
		const durationS = m.statusSince ? Math.round((now - Date.parse(m.statusSince)) / 1000) : null;
		addEvent({ monitorId: m.id, at: iso, from: n.from, to: n.status, message: r.message, causeId: n.causeId, durationS });
		if (n.notify === 'up') enqueue({ kind: 'up', monitorId: m.id, message: r.message, durationS });
		if (n.notify === 'partial') enqueue({ kind: 'partial', monitorId: m.id, message: r.message, durationS: null });
	}
	// Down on its own account and nobody told yet (also when what it depended on came back but it
	// didn't), or the rest of a project that was partly down going down too.
	if (n.status === 'down' && !queuedDown(m.id) && ((n.notify === 'down' && n.from === 'partial') || (!m.notifiedAt && (n.notify === 'down' || !n.causeId)))) {
		enqueue({ kind: 'down', monitorId: m.id, message: r.message, durationS: null });
	}
	// A container's project rolls up its status: work it out again now, not at its next check.
	const project = n.status !== m.status && m.sourceId ? projectOf(m) : null;
	if (project) {
		const p = sourceMonitors(m.sourceId!).find((x) => x.externalId === project);
		if (p) nextAt.set(p.id, 0);
	}

	const fast = n.status === 'pending' || (n.status === 'down' && n.failures < 2);
	nextAt.set(m.id, now + (fast ? Math.min(RETRY_S, m.intervalS) : m.intervalS) * 1000);
}

/** The dead man's switch: an outside service that alerts when these stop (if the NAS itself goes down). */
async function sendHeartbeat() {
	const { heartbeatUrl, heartbeatSeconds } = getSettings();
	if (!heartbeatUrl) return;
	if (heartbeat.at && Date.now() - Date.parse(heartbeat.at) < heartbeatSeconds * 1000 - 1000) return;
	heartbeat.at = new Date().toISOString();
	try {
		const res = await fetch(heartbeatUrl, { signal: AbortSignal.timeout(10_000) });
		heartbeat.ok = res.ok;
		heartbeat.message = res.ok ? null : `HTTP ${res.status}`;
	} catch (err) {
		heartbeat.ok = false;
		heartbeat.message = err instanceof Error ? (err.cause instanceof Error ? err.cause.message : err.message) : String(err);
	}
}

function prune() {
	const s = getSettings();
	try {
		pruneHistory(s.keepChecksDays, s.keepHourlyDays);
	} catch (err) {
		console.error('[vigil] prune:', err);
	}
}
