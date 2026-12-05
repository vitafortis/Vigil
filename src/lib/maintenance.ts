/**
 * When maintenance windows are on. One-off windows are a start and an end; daily and weekly
 * ones start at a wall-clock time (the server's time zone, TZ) and last durationMin.
 */
import type { Maintenance, Monitor } from './types.ts';

type Window = Pick<Maintenance, 'repeat' | 'start' | 'end' | 'time' | 'durationMin' | 'days' | 'enabled'>;

const MIN = 60_000;

/** Today's (or `day`'s) start of a repeating window, local time. */
function startOn(day: Date, time: string): Date {
	const [h, m] = time.split(':').map(Number);
	const d = new Date(day);
	d.setHours(h || 0, m || 0, 0, 0);
	return d;
}

/** The occurrence that covers `at`, if any: [start, end] in ms. */
export function activeRange(w: Window, at = Date.now()): [number, number] | null {
	if (!w.enabled) return null;
	if (w.repeat === 'once') {
		const s = w.start ? Date.parse(w.start) : NaN;
		const e = w.end ? Date.parse(w.end) : Infinity;
		return Number.isFinite(s) && s <= at && at < e ? [s, e] : null;
	}
	if (!w.time || !w.durationMin) return null;
	// An occurrence that started yesterday (or up to a week ago) may still be running.
	const lookback = Math.ceil(w.durationMin / 1440) + 1;
	for (let i = 0; i <= lookback; i++) {
		const day = new Date(at);
		day.setDate(day.getDate() - i);
		if (w.repeat === 'weekly' && !w.days.includes(day.getDay())) continue;
		const s = startOn(day, w.time).getTime();
		const e = s + w.durationMin * MIN;
		if (s <= at && at < e) return [s, e];
	}
	return null;
}

export const isActive = (w: Window, at = Date.now()) => activeRange(w, at) !== null;

/** The next time it starts after `at` (null: never again). */
export function nextStart(w: Window, at = Date.now()): number | null {
	if (!w.enabled) return null;
	if (w.repeat === 'once') {
		const s = w.start ? Date.parse(w.start) : NaN;
		return Number.isFinite(s) && s > at ? s : null;
	}
	if (!w.time || !w.durationMin) return null;
	for (let i = 0; i <= 8; i++) {
		const day = new Date(at);
		day.setDate(day.getDate() + i);
		if (w.repeat === 'weekly' && !w.days.includes(day.getDay())) continue;
		const s = startOn(day, w.time).getTime();
		if (s > at) return s;
	}
	return null;
}

/** Whether a window covers a monitor. */
export function covers(w: Pick<Maintenance, 'scope'>, m: Pick<Monitor, 'id' | 'tags' | 'sourceId'>): boolean {
	const s = w.scope;
	return s.all || s.monitorIds.includes(m.id) || (!!m.sourceId && s.sourceIds.includes(m.sourceId)) || m.tags.some((t) => s.tags.includes(t));
}
