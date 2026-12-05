/**
 * What one check result does to a monitor: its new status, failure count and cause, whether
 * that's a change worth recording, and what (if anything) to send. Pure, so it can be tested.
 */
import type { Monitor, MonitorStatus } from '#lib/types.ts';
import type { CheckResult } from './checks/index.ts';

export type Prev = Pick<Monitor, 'status' | 'failures' | 'retries' | 'statusSince' | 'causeId'> & {
	/** The last settled status (up, down, unknown…) before a run of failures; pending never is. */
	settled: MonitorStatus;
};

export type Next = {
	status: MonitorStatus;
	failures: number;
	causeId: string | null;
	/** Settled status changed: record it in the timeline. */
	changed: boolean;
	/** The settled status this replaced. */
	from: MonitorStatus;
	notify: 'down' | 'partial' | 'up' | null;
	/** 1 up, 0 down, 2 pending, 3 maintenance, 4 partial; null: not recorded. */
	beat: 0 | 1 | 2 | 3 | 4 | null;
};

/**
 * @param cause the root of whatever this depends on that's failing (from `causeOf`), or null.
 * @param maintenance whether a maintenance window covers it now.
 */
export function nextState(prev: Prev, r: CheckResult, cause: string | null, maintenance: boolean): Next {
	const from = prev.status === 'pending' ? prev.settled : prev.status;
	let status: MonitorStatus;
	let failures = prev.failures;
	let causeId: string | null = null;
	let beat: Next['beat'];

	if (r.ok === true && r.partial) {
		// Partly down waits out the retries like down does (a project's containers already have).
		failures++;
		status = failures >= Math.max(1, prev.retries) || from === 'partial' || from === 'down' ? 'partial' : 'pending';
		beat = status === 'partial' ? 4 : 2;
	} else if (r.ok === true) {
		failures = 0;
		status = 'up';
		beat = 1;
	} else if (r.ok === false) {
		failures++;
		causeId = cause;
		// Its dependency already failing explains it: no need to wait out the retries.
		status = failures >= Math.max(1, prev.retries) || from === 'down' || cause ? 'down' : 'pending';
		beat = status === 'down' ? 0 : 2;
	} else {
		// Can't tell. With a failing dependency, it's as unreachable as down for uptime.
		failures = 0;
		causeId = cause;
		status = 'unknown';
		beat = cause ? 0 : null;
	}

	if (maintenance) {
		status = 'maintenance';
		failures = 0;
		causeId = null;
		beat = 3;
	}

	const settledNow = status === 'pending' ? from : status;
	const changed = settledNow !== from;
	let notify: Next['notify'] = null;
	if (changed && status === 'down') notify = 'down';
	else if (changed && status === 'partial') notify = 'partial';
	else if (changed && status === 'up' && (from === 'down' || from === 'partial' || from === 'unknown')) notify = 'up';
	return { status, failures, causeId, changed, from, notify, beat };
}

/**
 * The root of what `m` depends on that's failing: follows dependencies (and their own causes)
 * up to the first failing thing whose own dependencies are fine.
 */
export function causeOf(m: Pick<Monitor, 'id' | 'dependsOn'>, byId: { get(id: string): Pick<Monitor, 'id' | 'dependsOn' | 'status' | 'causeId' | 'enabled'> | undefined }): string | null {
	const failing = (s: MonitorStatus) => s === 'down' || s === 'pending' || s === 'unknown';
	const seen = new Set<string>([m.id]);
	let frontier = m.dependsOn;
	let found: string | null = null;
	for (let depth = 0; depth < 10 && frontier.length; depth++) {
		const next: string[] = [];
		for (const id of frontier) {
			if (seen.has(id)) continue;
			seen.add(id);
			const d = byId.get(id);
			if (!d || !d.enabled || !failing(d.status)) continue;
			// An unknown dependency only counts if it's unknown because of something else.
			if (d.status === 'unknown' && !d.causeId && !d.dependsOn.length) continue;
			found = d.causeId && byId.get(d.causeId) ? d.causeId : d.id;
			next.push(...d.dependsOn);
		}
		if (found && !next.some((id) => !seen.has(id) && failing(byId.get(id)?.status ?? 'up'))) return found;
		frontier = next;
	}
	return found;
}

/**
 * A compose project from its containers' statuses: up while none is down, down when all are,
 * partial in between. Failing (not yet down) counts as up; paused and in-maintenance ones don't
 * count, nor do unknown ones (not checked yet, or their environment is down).
 */
export function projectState(members: Pick<Monitor, 'name' | 'status'>[]): CheckResult {
	const counted = members.filter((c) => c.status !== 'paused' && c.status !== 'maintenance' && c.status !== 'unknown');
	if (!counted.length) return { ok: null, message: members.length ? 'No container has a status yet' : 'No watched containers' };
	const down = counted.filter((c) => c.status === 'down').map((c) => c.name).sort();
	const up = counted.length - down.length;
	if (!down.length) return { ok: true, message: `${up} of ${counted.length} up` };
	if (!up) return { ok: false, message: `All ${counted.length} down: ${down.join(', ')}` };
	return { ok: true, partial: true, message: `${up} of ${counted.length} up · down: ${down.join(', ')}` };
}
