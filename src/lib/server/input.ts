/** Turns request bodies into validated records. Throws BadRequest with what's wrong. */
import { MANUAL_KINDS, type ChannelConfig, type ChannelKind, type ChannelSecrets, type HttpMethod, type Maintenance, type MaintenanceScope, type MonitorConfig, type MonitorKind, type Rule, type GroupRule, type SourceConfig, type SourceKind, type StatusPageGroup } from '#lib/types.ts';
import { PRIVATE_RANGES } from './auth-config.ts';
import { BadRequest, bool, httpUrl, int, list, oneOf, str, stringMap } from './http.ts';
import { isRange } from './net.ts';
import type { MonitorInput } from './store.ts';
import type { AuthSettings, Settings } from '#lib/types.ts';

const HTTP_METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'] as const satisfies readonly HttpMethod[];
const RECORD_TYPES = ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS', 'SRV', 'CAA'] as const;

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

const tags = (b: Record<string, unknown>) => [...new Set(list(b, 'tags').map((t) => t.toLowerCase().replace(/\s+/g, '-').slice(0, 40)))].slice(0, 30);

/** The check settings every kind shares, and each kind's own. `kind` decides which fields matter. */
export function parseMonitorConfig(kind: MonitorKind, raw: unknown): MonitorConfig {
	const c = obj(raw);
	const out: MonitorConfig = {};
	const channels = c.channels === null || c.channels === undefined ? null : list(c, 'channels');
	out.channels = channels;
	switch (kind) {
		case 'http':
		case 'pangolin-resource': {
			const url = httpUrl(str(c, 'url', { required: kind === 'http', max: 2000 }), 'The URL');
			if (url) out.url = url;
			out.method = oneOf(c, 'method', HTTP_METHODS, 'GET');
			out.headers = stringMap(c, 'headers');
			out.body = str(c, 'body', { max: 20_000 }) ?? undefined;
			out.acceptStatus = str(c, 'acceptStatus', { max: 100 }) ?? undefined;
			if (out.acceptStatus && !/^\s*(\d{3}(\s*-\s*\d{3})?|[1-5]xx)(\s*,\s*(\d{3}(\s*-\s*\d{3})?|[1-5]xx))*\s*$/i.test(out.acceptStatus)) {
				throw new BadRequest('Accepted status codes look like 200-399, 2xx or 200,204');
			}
			out.keyword = str(c, 'keyword', { max: 500 }) ?? undefined;
			out.keywordInvert = bool(c, 'keywordInvert', false);
			out.jsonPath = str(c, 'jsonPath', { max: 200 }) ?? undefined;
			out.jsonExpected = str(c, 'jsonExpected', { max: 500 }) ?? undefined;
			out.maxRedirects = int(c, 'maxRedirects', { min: 0, max: 20 }) ?? (kind === 'http' ? 5 : 0);
			out.ignoreTls = bool(c, 'ignoreTls', false);
			out.certExpiryDays = int(c, 'certExpiryDays', { min: 0, max: 365 }) ?? 14;
			if (kind === 'pangolin-resource') {
				out.checkPublic = bool(c, 'checkPublic', true);
				const path = str(c, 'checkPath', { max: 500 });
				if (path && (!path.startsWith('/') || path.startsWith('//') || /\s/.test(path))) throw new BadRequest('The check path starts with / and has no spaces, like /health');
				out.checkPath = path && path !== '/' ? path : undefined;
			}
			break;
		}
		case 'tcp':
			out.host = str(c, 'host', { required: true, max: 255 })!;
			out.port = int(c, 'port', { min: 1, max: 65535 }) ?? undefined;
			if (!out.port) throw new BadRequest('"port" is required');
			break;
		case 'ping':
			out.host = str(c, 'host', { required: true, max: 255 })!;
			if (out.host.startsWith('-')) throw new BadRequest('Not a host name');
			break;
		case 'dns':
			out.host = str(c, 'host', { required: true, max: 255 })!;
			out.recordType = oneOf(c, 'recordType', RECORD_TYPES, 'A');
			out.resolver = str(c, 'resolver', { max: 200 }) ?? undefined;
			out.expected = str(c, 'expected', { max: 500 }) ?? undefined;
			break;
		case 'arcane-container':
			out.healthMatters = bool(c, 'healthMatters', true);
			break;
	}
	return out;
}

/** A monitor someone adds or edits. Discovered ones only take the settings that are theirs. */
export function parseMonitor(b: Record<string, unknown>, defaults: Settings, existing?: { kind: MonitorKind; discovered: boolean }): MonitorInput {
	const kind = existing?.kind ?? oneOf(b, 'kind', MANUAL_KINDS as readonly MonitorKind[], 'http');
	if (!existing && !MANUAL_KINDS.includes(kind)) throw new BadRequest('Only HTTP, TCP, ping and DNS monitors are added by hand; the rest come from connections');
	const config = parseMonitorConfig(kind, b.config);
	const fallbackName = config.url ? new URL(config.url).host : (config.host ?? 'Monitor');
	return {
		name: str(b, 'name', { max: 120 }) ?? fallbackName,
		kind,
		config,
		intervalS: int(b, 'intervalS', { min: 15, max: 86400 }) ?? defaults.intervalS,
		retries: int(b, 'retries', { min: 1, max: 20 }) ?? defaults.retries,
		timeoutS: int(b, 'timeoutS', { min: 1, max: 120 }) ?? defaults.timeoutS,
		reminderMin: int(b, 'reminderMin', { min: 0, max: 10080 }),
		tags: tags(b),
		enabled: bool(b, 'enabled', true),
		dependsOn: list(b, 'dependsOn')
	};
}

/** Arcane grouping rules: a name and at least one pattern each; names are unique. */
function groupRules(raw: unknown): GroupRule[] {
	if (raw == null || raw === '') return [];
	if (!Array.isArray(raw)) throw new BadRequest('"groups" is a list');
	if (raw.length > 50) throw new BadRequest('At most 50 groups');
	const out: GroupRule[] = [];
	for (const r of raw.map(obj)) {
		const name = str(r, 'name', { max: 100 });
		const match = list(r, 'match').slice(0, 20);
		if (!name && !match.length) continue;
		if (!name) throw new BadRequest('Each group needs a name');
		if (!match.length) throw new BadRequest(`Group "${name}" needs at least one pattern`);
		if (match.some((p) => p.length > 200)) throw new BadRequest('Patterns are at most 200 characters');
		if (out.some((g) => g.name.toLowerCase() === name.toLowerCase())) throw new BadRequest(`Two groups are called "${name}"`);
		out.push({ name, match, forgetGone: bool(r, 'forgetGone', false) });
	}
	return out;
}

export function parseSource(b: Record<string, unknown>, kind?: SourceKind): { name: string; kind: SourceKind; config: SourceConfig; apiKey: string | undefined } {
	const k = kind ?? oneOf(b, 'kind', ['pangolin', 'arcane'] as const, 'pangolin');
	const c = obj(b.config);
	const url = httpUrl(str(c, 'url', { required: true, max: 500 }), 'The address')!.replace(/\/+$/, '');
	const config: SourceConfig = {
		url,
		syncSeconds: int(c, 'syncSeconds', { min: 15, max: 3600 }) ?? 60,
		autoMonitor: bool(c, 'autoMonitor', true),
		exclude: list(c, 'exclude'),
		tags: tags(c),
		intervalS: int(c, 'intervalS', { min: 15, max: 86400 }) ?? 60,
		retries: int(c, 'retries', { min: 1, max: 20 }) ?? 3
	};
	if (k === 'pangolin') {
		config.orgId = str(c, 'orgId', { required: true, max: 200 })!;
		config.checkPublic = bool(c, 'checkPublic', true);
		config.acceptStatus = str(c, 'acceptStatus', { max: 100 }) ?? '200-399,401,403';
		config.ignoreTls = bool(c, 'ignoreTls', false);
	} else {
		config.environments = list(c, 'environments');
		config.groups = groupRules(c.groups);
	}
	const apiKey = typeof b.apiKey === 'string' ? b.apiKey.trim() : undefined;
	return { name: str(b, 'name', { max: 100 }) ?? (k === 'pangolin' ? 'Pangolin' : 'Arcane'), kind: k, config, apiKey };
}

const CHANNEL_KINDS = ['slack', 'discord', 'email', 'twilio', 'ntfy', 'gotify', 'telegram', 'pushover', 'teams', 'matrix', 'apprise', 'webhook'] as const satisfies readonly ChannelKind[];

/** A channel's settings; secrets left blank keep what's stored (undefined), unless `clear` names them. */
export function parseChannel(b: Record<string, unknown>, kind?: ChannelKind) {
	const k = kind ?? oneOf(b, 'kind', CHANNEL_KINDS, 'slack');
	const c = obj(b.config);
	const s = obj(b.secrets);
	const config: ChannelConfig = {};
	const secret = (key: keyof ChannelSecrets) => (typeof s[key] === 'string' && (s[key] as string).trim() ? (s[key] as string).trim() : undefined);
	const secrets: ChannelSecrets = {};
	const take = (...keys: (keyof ChannelSecrets)[]) => keys.forEach((key) => (secrets[key] = secret(key)));
	const recipients = () => list(c, 'to');
	switch (k) {
		case 'slack':
		case 'discord':
		case 'teams':
			// A plain setting, shown when editing (older versions kept it encrypted; see moveChatWebhooks).
			config.url = httpUrl(str(c, 'url', { required: true, max: 2000 }), 'The webhook URL')!;
			break;
		case 'email':
			config.host = str(c, 'host', { required: true, max: 255 })!;
			config.security = oneOf(c, 'security', ['tls', 'starttls', 'none'] as const, 'starttls');
			config.port = int(c, 'port', { min: 1, max: 65535 }) ?? (config.security === 'tls' ? 465 : config.security === 'none' ? 25 : 587);
			config.username = str(c, 'username', { max: 255 }) ?? undefined;
			config.from = str(c, 'from', { required: true, max: 255 })!;
			config.to = recipients();
			if (!config.to.length) throw new BadRequest('Add at least one recipient');
			take('password');
			break;
		case 'twilio':
			config.accountSid = str(c, 'accountSid', { required: true, max: 100 })!;
			config.from = str(c, 'from', { required: true, max: 50 })!;
			config.to = recipients();
			if (!config.to.length) throw new BadRequest('Add at least one phone number');
			for (const n of [...config.to, ...(config.from.startsWith('MG') ? [] : [config.from])]) if (!/^\+\d{6,16}$/.test(n)) throw new BadRequest(`${n}: phone numbers are in E.164 form, like +15551234567`);
			take('token');
			break;
		case 'ntfy':
			config.url = httpUrl(str(c, 'url', { max: 500 }) ?? 'https://ntfy.sh', 'The server')!;
			config.topic = str(c, 'topic', { required: true, max: 200 })!;
			config.priority = int(c, 'priority', { min: 1, max: 5 }) ?? undefined;
			take('token');
			break;
		case 'gotify':
			config.url = httpUrl(str(c, 'url', { required: true, max: 500 }), 'The server')!;
			config.priority = int(c, 'priority', { min: 0, max: 10 }) ?? undefined;
			take('token');
			break;
		case 'telegram':
			config.chatId = str(c, 'chatId', { required: true, max: 100 })!;
			take('token');
			break;
		case 'pushover':
			config.priority = int(c, 'priority', { min: -2, max: 1 }) ?? undefined;
			take('token', 'userKey');
			break;
		case 'matrix':
			config.url = httpUrl(str(c, 'url', { required: true, max: 500 }), 'The homeserver')!;
			config.room = str(c, 'room', { required: true, max: 255 })!;
			take('token');
			break;
		case 'apprise':
			config.url = httpUrl(str(c, 'url', { required: true, max: 500 }), "The Apprise API's address")!;
			config.appriseTag = str(c, 'appriseTag', { max: 100 }) ?? undefined;
			take('webhook');
			break;
		case 'webhook':
			config.url = httpUrl(str(c, 'url', { required: true, max: 2000 }), 'The URL')!;
			config.method = oneOf(c, 'method', ['POST', 'PUT'] as const, 'POST');
			config.headers = stringMap(c, 'headers');
			config.template = str(c, 'template', { max: 20_000 }) ?? undefined;
			if (config.template) {
				try {
					JSON.parse(config.template.replace(/\{\{\s*\w+\s*\}\}/g, 'x'));
				} catch {
					throw new BadRequest("The template isn't JSON (with {{placeholders}} inside strings)");
				}
			}
			take('token');
			break;
	}
	// Explicitly cleared secrets become '' (the store removes them).
	for (const key of list(b, 'clearSecrets')) if (['password', 'token', 'webhook', 'userKey'].includes(key)) secrets[key as keyof ChannelSecrets] = '';
	return {
		name: str(b, 'name', { max: 100 }) ?? k,
		kind: k,
		config,
		secrets,
		enabled: bool(b, 'enabled', true),
		isDefault: bool(b, 'isDefault', true),
		sendRecovery: bool(b, 'sendRecovery', true)
	};
}

export function parseRule(b: Record<string, unknown>): Omit<Rule, 'id' | 'position'> {
	const m = obj(b.match);
	const channelIds = list(b, 'channelIds');
	const reminderMin = int(b, 'reminderMin', { min: 0, max: 10080 });
	const exclusive = bool(b, 'exclusive', false);
	if (!channelIds.length && (reminderMin == null || exclusive)) throw new BadRequest(exclusive ? 'Pick at least one channel' : 'Pick a channel or a reminder');
	return {
		name: str(b, 'name', { max: 100 }) ?? 'Rule',
		match: { sourceIds: list(m, 'sourceIds'), kinds: list(m, 'kinds') as MonitorKind[], tags: list(m, 'tags'), names: list(m, 'names') },
		channelIds,
		exclusive,
		enabled: bool(b, 'enabled', true),
		reminderMin
	};
}

const scope = (raw: unknown): MaintenanceScope => {
	const s = obj(raw);
	return { all: bool(s, 'all', false), monitorIds: list(s, 'monitorIds'), tags: list(s, 'tags'), sourceIds: list(s, 'sourceIds') };
};

export function parseMaintenance(b: Record<string, unknown>): Omit<Maintenance, 'id' | 'createdAt' | 'createdBy' | 'active' | 'nextStart'> {
	const repeat = oneOf(b, 'repeat', ['once', 'daily', 'weekly'] as const, 'once');
	const sc = scope(b.scope);
	if (!sc.all && !sc.monitorIds.length && !sc.tags.length && !sc.sourceIds.length) throw new BadRequest('Pick what it covers');
	const iso = (key: string, required: boolean) => {
		const v = str(b, key, { required, max: 50 });
		if (!v) return null;
		const t = Date.parse(v);
		if (Number.isNaN(t)) throw new BadRequest(`"${key}" isn't a date and time`);
		return new Date(t).toISOString();
	};
	const out = {
		title: str(b, 'title', { required: true, max: 200 })!,
		scope: sc,
		repeat,
		start: null as string | null,
		end: null as string | null,
		time: null as string | null,
		durationMin: null as number | null,
		days: [] as number[],
		enabled: bool(b, 'enabled', true)
	};
	if (repeat === 'once') {
		out.start = iso('start', true);
		out.end = iso('end', false);
		if (out.end && out.start && out.end <= out.start) throw new BadRequest('It ends before it starts');
	} else {
		const time = str(b, 'time', { required: true, max: 5 })!;
		if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(time)) throw new BadRequest('The time looks like 03:30');
		out.time = time;
		out.durationMin = int(b, 'durationMin', { min: 1, max: 7 * 1440 }) ?? 60;
		if (repeat === 'weekly') {
			out.days = [...new Set(list(b, 'days').map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort();
			if (!out.days.length) throw new BadRequest('Pick at least one day');
		}
	}
	return out;
}

export function parseStatusPage(b: Record<string, unknown>) {
	const slug = (str(b, 'slug', { required: true, max: 60 }) ?? '').toLowerCase();
	if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) throw new BadRequest('The address uses lowercase letters, numbers and dashes');
	const groups: StatusPageGroup[] = (Array.isArray(b.groups) ? b.groups : []).slice(0, 50).map((g) => {
		const o = obj(g);
		return { name: str(o, 'name', { max: 100 }) ?? '', monitorIds: list(o, 'monitorIds') };
	});
	return {
		slug,
		title: str(b, 'title', { required: true, max: 120 })!,
		description: str(b, 'description', { max: 2000 }) ?? '',
		groups: groups.filter((g) => g.monitorIds.length || g.name),
		showDetails: bool(b, 'showDetails', false),
		published: bool(b, 'published', true)
	};
}

export function parseSettings(b: Record<string, unknown>, current: Settings): Settings {
	const publicUrl = (httpUrl(str(b, 'publicUrl', { max: 300 }), 'The public address') ?? '').replace(/\/+$/, '');
	const heartbeatUrl = httpUrl(str(b, 'heartbeatUrl', { max: 1000 }), 'The heartbeat URL') ?? '';
	return {
		...current,
		intervalS: int(b, 'intervalS', { min: 15, max: 86400 }) ?? current.intervalS,
		retries: int(b, 'retries', { min: 1, max: 20 }) ?? current.retries,
		timeoutS: int(b, 'timeoutS', { min: 1, max: 120 }) ?? current.timeoutS,
		reminderMin: int(b, 'reminderMin', { min: 0, max: 10080 }) ?? current.reminderMin,
		groupSeconds: int(b, 'groupSeconds', { min: 0, max: 600 }) ?? current.groupSeconds,
		keepChecksDays: int(b, 'keepChecksDays', { min: 1, max: 365 }) ?? current.keepChecksDays,
		keepHourlyDays: int(b, 'keepHourlyDays', { min: 7, max: 3650 }) ?? current.keepHourlyDays,
		publicUrl,
		heartbeatUrl,
		heartbeatSeconds: int(b, 'heartbeatSeconds', { min: 30, max: 3600 }) ?? current.heartbeatSeconds
	};
}

export function parseAuthSettings(b: Record<string, unknown>): AuthSettings {
	const o = obj(b.oidc);
	const p = obj(b.proxy);
	const a = obj(b.access);
	const issuer = str(o, 'issuer', { max: 500 }) ?? '';
	const enabled = bool(o, 'enabled', false);
	if (enabled) {
		httpUrl(issuer || null, 'The issuer');
		if (!str(o, 'clientId', { max: 300 })) throw new BadRequest('Single sign-on needs a client ID');
	}
	const trusted = list(p, 'trustedProxies');
	for (const t of trusted) if (!isRange(t)) throw new BadRequest(`${t} isn't an address or CIDR range`);
	return {
		required: bool(b, 'required', true),
		passwordForm: bool(b, 'passwordForm', true),
		oidc: {
			enabled,
			issuer,
			clientId: str(o, 'clientId', { max: 300 }) ?? '',
			hasSecret: false,
			scopes: str(o, 'scopes', { max: 300 }) ?? 'openid email profile',
			label: str(o, 'label', { max: 40 }) ?? 'SSO',
			groupsClaim: str(o, 'groupsClaim', { max: 100 }) ?? 'groups'
		},
		proxy: {
			enabled: bool(p, 'enabled', false),
			emailHeader: str(p, 'emailHeader', { max: 100 }) ?? 'Remote-Email',
			nameHeader: str(p, 'nameHeader', { max: 100 }) ?? '',
			groupsHeader: str(p, 'groupsHeader', { max: 100 }) ?? '',
			trustedProxies: trusted.length ? trusted : PRIVATE_RANGES,
			logoutUrl: httpUrl(str(p, 'logoutUrl', { max: 500 }), 'The logout URL') ?? ''
		},
		access: {
			allowedEmails: list(a, 'allowedEmails'),
			allowedGroups: list(a, 'allowedGroups'),
			adminEmails: list(a, 'adminEmails'),
			adminGroups: list(a, 'adminGroups'),
			memberEmails: list(a, 'memberEmails'),
			memberGroups: list(a, 'memberGroups'),
			defaultRole: oneOf(a, 'defaultRole', ['member', 'viewer'] as const, 'viewer')
		}
	};
}
