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
	'arcane-container': 'Container'
};

export const STATUS_LABEL: Record<MonitorStatus, string> = {
	up: 'Up',
	down: 'Down',
	pending: 'Failing',
	maintenance: 'Maintenance',
	paused: 'Paused',
	unknown: 'Unknown'
};

/** Worst first, for sorting lists. */
export const STATUS_ORDER: Record<MonitorStatus, number> = { down: 0, pending: 1, unknown: 2, maintenance: 3, up: 4, paused: 5 };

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

/** Where a monitor points, in one short line. */
/** The address a Pangolin resource's own check requests: its address, with the check path if one is set. */
export function checkUrl(c: { url?: string; checkPath?: string }): string | undefined {
	if (!c.url || !c.checkPath) return c.url;
	return new URL(c.checkPath, c.url).href;
}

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
		default:
			return m.facts.address ?? m.facts.type ?? '';
	}
}
