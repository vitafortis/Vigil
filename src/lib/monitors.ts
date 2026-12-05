/** Words and groupings for monitors, shared by the server (notifications) and the pages. */
import type { ChannelKind, MonitorKind, MonitorStatus } from './types.ts';

export const KIND_LABEL: Record<MonitorKind, string> = {
	http: 'HTTP',
	tcp: 'TCP port',
	ping: 'Ping',
	dns: 'DNS',
	connection: 'Connection',
	'pangolin-resource': 'Pangolin resource',
	'pangolin-site': 'Pangolin site',
	'arcane-environment': 'Arcane environment',
	'arcane-container': 'Container',
	'arcane-project': 'Compose project'
};

export const STATUS_LABEL: Record<MonitorStatus, string> = {
	up: 'Up',
	down: 'Down',
	partial: 'Partial',
	pending: 'Failing',
	maintenance: 'Maintenance',
	paused: 'Paused',
	unknown: 'Unknown'
};

/** Worst first, for sorting lists. */
export const STATUS_ORDER: Record<MonitorStatus, number> = { down: 0, partial: 1, pending: 2, unknown: 3, maintenance: 4, up: 5, paused: 6 };

export const CHANNEL_LABEL: Record<ChannelKind, string> = {
	slack: 'Slack',
	discord: 'Discord',
	email: 'Email',
	twilio: 'SMS (Twilio)',
	ntfy: 'ntfy',
	gotify: 'Gotify',
	telegram: 'Telegram',
	pushover: 'Pushover',
	teams: 'Microsoft Teams',
	matrix: 'Matrix',
	apprise: 'Apprise',
	webhook: 'Webhook'
};

/** The address a Pangolin resource's own check requests: its address, with the check path if one is set. */
export function checkUrl(c: { url?: string; checkPath?: string }): string | undefined {
	if (!c.url || !c.checkPath) return c.url;
	return new URL(c.checkPath, c.url).href;
}

/** Where a monitor points, in one short line. */
export function target(m: { kind: MonitorKind; config: { url?: string; checkPath?: string; host?: string; port?: number; recordType?: string }; facts: Record<string, string> }): string {
	switch (m.kind) {
		case 'http':
			return m.config.url ?? '';
		case 'tcp':
			return `${m.config.host ?? ''}:${m.config.port ?? ''}`;
		case 'ping':
			return m.config.host ?? '';
		case 'dns':
			return `${m.config.recordType ?? 'A'} ${m.config.host ?? ''}`;
		case 'pangolin-resource':
			return checkUrl(m.config) ?? m.facts.address ?? '';
		case 'arcane-container':
			return [m.facts.environment, m.facts.image].filter(Boolean).join(' · ');
		case 'arcane-project':
			return [m.facts.environment, m.facts.containers && `${m.facts.containers} containers`].filter(Boolean).join(' · ');
		default:
			return m.facts.address ?? m.facts.type ?? '';
	}
}

/** The external id of a compose project's monitor: `proj:<envId>:<project>`. */
export const projectExternalId = (envId: string, project: string) => `proj:${envId}:${project}`;

/** The external id of the project monitor a container rolls up into, if it's in a compose project. */
export function projectOf(m: { kind: MonitorKind; externalId: string | null; facts: Record<string, string> }): string | null {
	if (m.kind !== 'arcane-container' || !m.externalId || !m.facts.project) return null;
	return projectExternalId(m.externalId.split(':')[1] ?? '', m.facts.project);
}

/** The containers a project monitor rolls up, out of `all` (anything with the same connection will do). */
export function projectMembers<T extends { kind: MonitorKind; sourceId: string | null; externalId: string | null; facts: Record<string, string>; goneAt: string | null }>(
	project: { sourceId: string | null; externalId: string | null },
	all: T[]
): T[] {
	return all.filter((m) => m.sourceId === project.sourceId && !m.goneAt && projectOf(m) === project.externalId);
}
