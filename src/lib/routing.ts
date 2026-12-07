/** Which channels an alert about a monitor goes to. Shared by the notifier and the pages (to preview). */
import { globMatch } from './glob.ts';
import type { Channel, Monitor, Rule } from './types.ts';

/** A rule matches when every part it sets matches (an empty part matches anything). */
export function ruleMatches(r: Rule, m: Pick<Monitor, 'name' | 'kind' | 'sourceId' | 'tags'>): boolean {
	const x = r.match;
	if (x.sourceIds.length && !(m.sourceId && x.sourceIds.includes(m.sourceId))) return false;
	if (x.kinds.length && !x.kinds.includes(m.kind)) return false;
	if (x.tags.length && !m.tags.some((t) => x.tags.includes(t))) return false;
	if (x.names.length && !x.names.some((p) => globMatch(p, m.name))) return false;
	return true;
}

/**
 * A monitor's own channels when it picks them; otherwise the default channels plus every
 * matching rule's, or only the matching "only" rules' channels when any match.
 */
export function channelsFor(m: Pick<Monitor, 'name' | 'kind' | 'sourceId' | 'tags' | 'config'>, rules: Rule[], channels: Channel[]): Channel[] {
	const enabled = channels.filter((c) => c.enabled);
	if (m.config.channels) return enabled.filter((c) => m.config.channels!.includes(c.id));
	const matched = rules.filter((r) => r.enabled && ruleMatches(r, m));
	const exclusive = matched.filter((r) => r.exclusive);
	const ids = new Set<string>();
	if (exclusive.length) for (const r of exclusive) r.channelIds.forEach((id) => ids.add(id));
	else {
		for (const c of enabled) if (c.isDefault) ids.add(c.id);
		for (const r of matched) r.channelIds.forEach((id) => ids.add(id));
	}
	return enabled.filter((c) => ids.has(c.id));
}

/**
 * How often to remind while a monitor stays down, in minutes (0: never): its own setting,
 * else the most frequent of its matching rules' (0 only when they all say never), else the default.
 */
export function reminderFor(m: Pick<Monitor, 'name' | 'kind' | 'sourceId' | 'tags' | 'reminderMin'>, rules: Rule[], fallback: number): number {
	if (m.reminderMin != null) return m.reminderMin;
	const set = rules.filter((r) => r.enabled && r.reminderMin != null && ruleMatches(r, m)).map((r) => r.reminderMin!);
	if (!set.length) return fallback;
	const on = set.filter((n) => n > 0);
	return on.length ? Math.min(...on) : 0;
}
