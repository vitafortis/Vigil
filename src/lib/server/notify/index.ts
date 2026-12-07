/**
 * The outbox. Status changes wait a few seconds (Settings → groupSeconds) so that when a host
 * dies, its containers, resources and tunnel go out as one message naming the root cause, not
 * twenty. Anything that is down because something it depends on is down is listed under that
 * one ("Also affected"), and gets no alert or recovery of its own. Likewise a container whose
 * compose project's alert goes out in the same message is listed under the project.
 */
import type { Channel, Monitor } from '#lib/types.ts';
import { projectOf } from '#lib/monitors.ts';
import { channelsFor, reminderFor } from '#lib/routing.ts';
import { getChannelSecrets, getKv, getSettings, listChannels, listMonitors, listRules, logActivity, setChannelResult, setKv, setNotified } from '../store.ts';
import { sendTo } from './channels.ts';
import { compose, duration, type Alert } from './message.ts';

type Queued = { kind: 'down' | 'partial' | 'up'; monitorId: string; at: number; message: string; durationS: number | null };

const queue: Queued[] = [];

export function enqueue(q: Omit<Queued, 'at'>) {
	queue.push({ ...q, at: Date.now() });
}

/** Whether a down alert for it is already waiting. */
export const queuedDown = (monitorId: string) => queue.some((q) => q.kind === 'down' && q.monitorId === monitorId);

/** Down because of something else that's down, transitively. */
function rootOf(m: Monitor, byId: Map<string, Monitor>): Monitor {
	let cur = m;
	for (let i = 0; i < 10 && cur.causeId; i++) {
		const next = byId.get(cur.causeId);
		if (!next || next.id === cur.id || (next.status !== 'down' && next.status !== 'unknown')) break;
		cur = next;
	}
	return cur;
}

/** Sends whatever has waited long enough; called every couple of seconds. */
export async function flush() {
	if (!queue.length) return;
	const { groupSeconds, publicUrl } = getSettings();
	if (Date.now() - queue[0].at < groupSeconds * 1000) return;
	const batch = queue.splice(0, queue.length);
	const all = listMonitors();
	const byId = new Map(all.map((m) => [m.id, m]));
	const alerts: { alert: Alert; monitor: Monitor }[] = [];
	const seen = new Set<string>();
	// Projects going down or partly down in this batch: their containers are listed under them.
	const projects = new Map<string, Monitor>();
	for (const q of batch) {
		const m = byId.get(q.monitorId);
		if (m?.kind === 'arcane-project' && m.enabled && q.kind !== 'up' && (m.status === 'down' || m.status === 'partial')) projects.set(`${m.sourceId}/${m.externalId}`, m);
	}
	const projectFor = (m: Monitor) => {
		const ext = projectOf(m);
		return ext ? projects.get(`${m.sourceId}/${ext}`) : undefined;
	};
	/** What's down because of `m` (for a project, because of its down containers, which its message names). */
	const affectedBy = (m: Monitor) => {
		const own = all.filter((x) => x.enabled && x.status === 'down' && projectFor(x)?.id === m.id);
		const roots = new Set([m.id, ...own.map((x) => x.id)]);
		const rest = all.filter((x) => !roots.has(x.id) && x.enabled && (x.status === 'down' || x.status === 'unknown') && roots.has(rootOf(x, byId).id));
		return rest.map((x) => x.name);
	};

	for (const q of batch) {
		const m = byId.get(q.monitorId);
		if (!m || seen.has(`${q.kind}:${m.id}`)) continue;
		seen.add(`${q.kind}:${m.id}`);
		if (q.kind === 'down') {
			// Back up (or paused) before anyone was told: a blip, kept in the history only.
			if (m.status !== 'down') continue;
			const root = rootOf(m, byId);
			if (root.id !== m.id && root.status === 'down') continue; // its root's alert lists it
			if (projectFor(m)) continue; // its project's alert lists it
			alerts.push({ monitor: m, alert: { kind: 'down', monitor: m, message: m.lastMessage ?? q.message, affected: affectedBy(m) } });
		} else if (q.kind === 'partial') {
			if (m.status !== 'partial') continue;
			if (batch.some((b) => b.monitorId === m.id && b.at > q.at)) continue; // changed again since
			alerts.push({ monitor: m, alert: { kind: 'partial', monitor: m, message: m.lastMessage ?? q.message, affected: affectedBy(m) } });
		} else {
			// Only what someone was told was down gets a recovery.
			if (m.status !== 'up' || !m.notifiedAt) continue;
			if (batch.some((b) => b.kind === 'down' && b.monitorId === m.id && b.at > q.at)) continue;
			alerts.push({ monitor: m, alert: { kind: 'up', monitor: m, message: q.message, durationS: q.durationS, affected: [] } });
		}
	}
	if (!alerts.length) return;
	await deliver(alerts, publicUrl || null);
	const at = new Date().toISOString();
	for (const { alert, monitor } of alerts) setNotified(monitor.id, alert.kind === 'up' ? null : at);
}

/** Groups alerts per channel (each channel gets one message with its share) and sends them. */
async function deliver(items: { alert: Alert; monitor: Monitor }[], baseUrl: string | null) {
	const rules = listRules();
	const channels = listChannels();
	const per = new Map<string, { channel: Channel; alerts: Alert[] }>();
	for (const { alert, monitor } of items) {
		for (const c of channelsFor(monitor, rules, channels)) {
			if (alert.kind === 'up' && !c.sendRecovery) continue;
			const entry = per.get(c.id) ?? { channel: c, alerts: [] };
			entry.alerts.push(alert);
			per.set(c.id, entry);
		}
	}
	await Promise.all(
		[...per.values()].map(async ({ channel, alerts }) => {
			try {
				await sendTo(channel, getChannelSecrets(channel.id), compose(alerts, baseUrl));
				setChannelResult(channel.id, null);
			} catch (err) {
				const message = err instanceof Error ? err.message : String(err);
				setChannelResult(channel.id, message);
				logActivity('notify.failed', { target: channel.name, detail: message });
				console.error(`[vigil] ${channel.name}: ${message}`);
			}
		})
	);
	if (!per.size && items.some((i) => i.alert.kind === 'down')) console.warn('[vigil] Something went down, but no notification channel is set up for it.');
}

/** Sends a test message through one channel; throws with the service's reason. */
export async function sendTest(channel: Channel, secrets = getChannelSecrets(channel.id)) {
	const msg = compose([{ kind: 'test', monitor: { id: '', name: 'Vigil', kind: 'http', config: {}, facts: {} }, message: '', affected: [] }], null);
	await sendTo(channel, secrets, msg);
}

/** Reminders for what stays down, and certificate warnings; called every minute. */
export async function sweep() {
	const s = getSettings();
	const now = Date.now();
	const rules = listRules();
	const items: { alert: Alert; monitor: Monitor }[] = [];
	for (const m of listMonitors()) {
		if (!m.enabled) continue;
		const every = reminderFor(m, rules, s.reminderMin);
		if (m.status === 'down' && !m.causeId && m.notifiedAt && every > 0 && now - Date.parse(m.notifiedAt) >= every * 60_000) {
			const since = m.statusSince ? (now - Date.parse(m.statusSince)) / 1000 : null;
			items.push({ monitor: m, alert: { kind: 'reminder', monitor: m, message: m.lastMessage ?? '', durationS: since, affected: [] } });
		}
		const warn = certWarning(m, now);
		if (warn) items.push({ monitor: m, alert: { kind: 'cert', monitor: m, message: warn, affected: [] } });
	}
	if (!items.length) return;
	await deliver(items, s.publicUrl || null);
	const at = new Date().toISOString();
	for (const { alert, monitor } of items) if (alert.kind === 'reminder') setNotified(monitor.id, at);
}

const CERT_STAGES = [1, 3, 7];

/** A warning when a certificate crosses the monitor's threshold, then 7, 3 and 1 days: once each. */
function certWarning(m: Monitor, now: number): string | null {
	const limit = m.config.certExpiryDays ?? 14;
	if (!m.cert || limit <= 0) return null;
	const days = Math.floor((Date.parse(m.cert.expiresAt) - now) / 86400_000);
	if (days > limit) return null;
	const stage = days < 0 ? -1 : (CERT_STAGES.find((d) => days <= d && d < limit) ?? limit);
	const key = `cert:${m.id}`;
	const last = getKv<{ expiresAt: string; stage: number } | null>(key, null);
	// A renewed certificate starts over.
	if (last && last.expiresAt === m.cert.expiresAt && last.stage <= stage) return null;
	setKv(key, { expiresAt: m.cert.expiresAt, stage });
	if (days < 0) return `TLS certificate expired ${duration(-days * 86400)} ago`;
	return `TLS certificate expires in ${days === 0 ? 'less than a day' : `${days} day${days === 1 ? '' : 's'}`} (${new Date(m.cert.expiresAt).toDateString()})`;
}

export const _test = { rootOf, certWarning, queue };
