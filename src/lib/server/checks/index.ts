import { checkUrl, projectMembers } from '#lib/monitors.ts';
import type { Monitor } from '#lib/types.ts';
import { discoveredState } from '../sources/sync.ts';
import { projectState } from '../state.ts';
import { sourceMonitors } from '../store.ts';
import { checkHttp } from './http.ts';
import { checkDns, checkPing, checkTcp } from './net.ts';

/**
 * ok: up (true), down (false), or can't tell (null: no data, or what it depends on is down).
 * partial (with ok true): some of it is down, a compose project with some containers down.
 */
export type CheckResult = {
	ok: boolean | null;
	partial?: boolean;
	message: string;
	latencyMs?: number | null;
	cert?: { expiresAt: string; issuer: string | null } | null;
};

/** Runs one check. Discovered monitors read what their connection's last sync said. */
export async function runCheck(m: Monitor): Promise<CheckResult> {
	switch (m.kind) {
		case 'http':
			return checkHttp(m.config, m.timeoutS);
		case 'tcp':
			return checkTcp(m.config, m.timeoutS);
		case 'ping':
			return checkPing(m.config, m.timeoutS);
		case 'dns':
			return checkDns(m.config, m.timeoutS);
		case 'pangolin-resource': {
			const known = discoveredState(m);
			// Pangolin's own view first: an unhealthy target or offline site is down whatever the address answers.
			if (known.ok === false || !m.config.url || m.config.checkPublic === false) return known;
			const pub = await checkHttp({ ...m.config, url: checkUrl(m.config) }, m.timeoutS);
			if (!pub.ok) return pub;
			return { ...pub, message: known.ok ? `${pub.message} · ${known.message}` : pub.message };
		}
		case 'arcane-project':
			// What its containers' monitors say, so their retries, pauses and maintenance count.
			return projectState(projectMembers(m, m.sourceId ? sourceMonitors(m.sourceId) : []).filter((c) => c.enabled && !c.ignored));
		default:
			return discoveredState(m);
	}
}
