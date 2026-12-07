export type UserRole = 'admin' | 'member' | 'viewer';
export type UserSource = 'local' | 'oidc' | 'proxy';

export type User = {
	id: string;
	email: string;
	name: string | null;
	role: UserRole;
	source: UserSource;
	/** Set by hand: sign-in rules no longer change it. */
	rolePinned: boolean;
	/** Which sign-in rule gave an SSO user their role. */
	roleRule: string | null;
	hasPassword: boolean;
	createdAt: string;
	lastLoginAt: string | null;
};

/** The signed-in person, as the browser sees them. */
export type Viewer = { id: string; email: string; name: string | null; role: UserRole };

export type AuthSettings = {
	/** Off: anyone who can reach Vigil is an admin (behind a proxy that already signs people in). */
	required: boolean;
	/** The email and password form on the sign-in page. */
	passwordForm: boolean;
	oidc: { enabled: boolean; issuer: string; clientId: string; hasSecret: boolean; scopes: string; label: string; groupsClaim: string };
	proxy: { enabled: boolean; emailHeader: string; nameHeader: string; groupsHeader: string; trustedProxies: string[]; logoutUrl: string };
	access: {
		allowedEmails: string[];
		allowedGroups: string[];
		adminEmails: string[];
		adminGroups: string[];
		memberEmails: string[];
		memberGroups: string[];
		defaultRole: 'member' | 'viewer';
	};
};

/* ---------- monitors ---------- */

/**
 * What a monitor checks. The first four are added by hand; the rest are discovered from a
 * connection: Pangolin's resources (checked at their public address) and sites (Newt tunnels),
 * and Arcane's environments (Docker hosts), containers and compose projects (rolled up from their
 * containers). `connection` is the API itself.
 */
export type MonitorKind = 'http' | 'tcp' | 'ping' | 'dns' | 'connection' | 'pangolin-resource' | 'pangolin-site' | 'arcane-environment' | 'arcane-container' | 'arcane-project';

export const MANUAL_KINDS: MonitorKind[] = ['http', 'tcp', 'ping', 'dns'];

/**
 * up and down are confirmed; pending is failing but not yet for `retries` checks in a row;
 * partial is a compose project with some of its containers down (and some up); maintenance is inside a window (checks run, alerts don't); paused isn't checked; unknown has
 * no result yet, or can't be checked because something it depends on is down.
 */
export type MonitorStatus = 'up' | 'down' | 'partial' | 'pending' | 'maintenance' | 'paused' | 'unknown';

export type HttpMethod = 'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'OPTIONS';

export type MonitorConfig = {
	/** http, pangolin-resource */
	url?: string;
	method?: HttpMethod;
	headers?: Record<string, string>;
	body?: string;
	/** "200-399", "200,204", "2xx". Blank: 200-399. */
	acceptStatus?: string;
	keyword?: string;
	/** Down when the keyword is found, instead of when it's missing. */
	keywordInvert?: boolean;
	/** A JSON path ("data.status") and the value it should have. */
	jsonPath?: string;
	jsonExpected?: string;
	maxRedirects?: number;
	ignoreTls?: boolean;
	/** Warn this many days before the TLS certificate expires; 0 turns it off. */
	certExpiryDays?: number;
	/** tcp, ping, dns */
	host?: string;
	port?: number;
	/** dns */
	recordType?: 'A' | 'AAAA' | 'CNAME' | 'MX' | 'TXT' | 'NS' | 'SRV' | 'CAA';
	resolver?: string;
	/** Down unless one of the answers contains this. */
	expected?: string;
	/** Pangolin resources: also check the address from here, not only what Pangolin says. */
	checkPublic?: boolean;
	/** Pangolin resources: check this path ("/health") on the resource's address instead of its root. Yours; sync keeps the address. */
	checkPath?: string;
	/** Arcane containers: also down while the Docker healthcheck says unhealthy. */
	healthMatters?: boolean;
	/** Channels this monitor notifies instead of what the rules pick (null: the rules). */
	channels?: string[] | null;
};

export type Monitor = {
	id: string;
	name: string;
	kind: MonitorKind;
	/** The connection that discovered it, and its id there (resource id, env/container name). */
	sourceId: string | null;
	externalId: string | null;
	config: MonitorConfig;
	intervalS: number;
	retries: number;
	timeoutS: number;
	/** Remind every N minutes while it stays down; 0: never. Null: what its rules or the default say. */
	reminderMin: number | null;
	tags: string[];
	enabled: boolean;
	/** A discovered monitor someone turned off; discovery won't turn it back on. */
	ignored: boolean;
	/** What this one can't work without: a down parent explains it (one alert, not many). */
	dependsOn: string[];
	/** Discovered by a connection, which keeps its name and address up to date. */
	discovered: boolean;
	/** The connection no longer lists it. */
	goneAt: string | null;
	status: MonitorStatus;
	statusSince: string | null;
	/** When down because a dependency is: that one's id. */
	causeId: string | null;
	lastCheckAt: string | null;
	lastLatencyMs: number | null;
	lastMessage: string | null;
	/** Failed checks in a row. */
	failures: number;
	/** When the last down alert went out; cleared once it's back up. */
	notifiedAt: string | null;
	cert: { expiresAt: string; issuer: string | null; checkedAt: string } | null;
	/** What the connection says about it: image, ports, domain, site… for display. */
	facts: Record<string, string>;
	createdAt: string;
};

/** A monitor with what the list shows: the last checks and recent uptime. */
export type MonitorSummary = Monitor & { beats: Beat[]; uptime24h: number | null };

/** One check's result. `s`: 1 up, 0 down, 2 pending, 3 maintenance, 4 partial. */
export type Beat = { at: number; s: 0 | 1 | 2 | 3 | 4; ms: number | null; msg?: string | null };

export type Uptime = { h24: number | null; d7: number | null; d30: number | null; d90: number | null };

/** A status change, the timeline of a monitor and what notifications are about. */
export type MonitorEvent = {
	id: number;
	monitorId: string;
	monitorName?: string;
	at: string;
	from: MonitorStatus;
	to: MonitorStatus;
	message: string | null;
	causeId: string | null;
	/** How long the previous status lasted, for recoveries. */
	durationS: number | null;
};

/* ---------- connections ---------- */

export type SourceKind = 'pangolin' | 'arcane';

/**
 * Arcane: a group of containers that rolls up like a compose project, for containers that come and
 * go under changing names (one per task or session). `match`: container-name globs, `image:` globs
 * against the image, `label:key=value`.
 */
export type GroupRule = {
	name: string;
	match: string[];
	/** Delete a member's monitor once its container is gone, instead of keeping it under "no longer listed". */
	forgetGone: boolean;
};

export type SourceConfig = {
	/** Pangolin: the Integration API base (https://api.pangolin.net/v1 for Pangolin Cloud). Arcane: its address. */
	url: string;
	/** Pangolin: the organization. */
	orgId?: string;
	/** Arcane: environments to watch (ids); blank: all. */
	environments?: string[];
	/** How often to ask for what exists, and (Arcane) container states. */
	syncSeconds: number;
	/** New things are monitored right away; off: they wait under Discovered for someone to accept. */
	autoMonitor: boolean;
	/** Names to skip ("*-backup", "watchtower"; "project:test-*" for compose projects); Arcane also skips containers labelled vigil.ignore=true. */
	exclude: string[];
	/** Tags every monitor from here gets. */
	tags: string[];
	/** Arcane: containers to roll up into one group, like a compose project. Matched in order; the first wins. */
	groups?: GroupRule[];
	/** Defaults for the monitors it creates. */
	intervalS: number;
	retries: number;
	/** Pangolin: also check each resource's address from here, not only what Pangolin says. */
	checkPublic?: boolean;
	/** Pangolin: answers that mean up for a resource behind Pangolin's sign-in. */
	acceptStatus?: string;
	ignoreTls?: boolean;
};

export type SourceStatus = 'unknown' | 'ok' | 'error';

export type Source = {
	id: string;
	name: string;
	kind: SourceKind;
	config: SourceConfig;
	hasKey: boolean;
	status: SourceStatus;
	lastError: string | null;
	syncedAt: string | null;
	createdAt: string;
	/** Its own monitor (the API being reachable). */
	monitorId: string | null;
	counts: { monitors: number; down: number; waiting: number; ignored: number };
};

/* ---------- notifications ---------- */

export type ChannelKind = 'slack' | 'discord' | 'email' | 'twilio' | 'ntfy' | 'gotify' | 'telegram' | 'pushover' | 'teams' | 'matrix' | 'apprise' | 'webhook';

/** Non-secret settings; each kind uses its own few. Secrets live apart, encrypted. */
export type ChannelConfig = {
	url?: string;
	/** email */
	host?: string;
	port?: number;
	security?: 'tls' | 'starttls' | 'none';
	username?: string;
	from?: string;
	to?: string[];
	/** twilio */
	accountSid?: string;
	/** ntfy, gotify, pushover */
	topic?: string;
	priority?: number;
	/** telegram, matrix */
	chatId?: string;
	room?: string;
	/** apprise: its notification URLs or a tag on the Apprise server. */
	appriseTag?: string;
	/** webhook */
	method?: 'POST' | 'PUT';
	headers?: Record<string, string>;
	/** A JSON template; {{name}}, {{status}}, {{message}}, {{url}}, {{text}}… are filled in. */
	template?: string;
};

export type ChannelSecrets = { password?: string; token?: string; webhook?: string; userKey?: string };

export type Channel = {
	id: string;
	name: string;
	kind: ChannelKind;
	config: ChannelConfig;
	secrets: (keyof ChannelSecrets)[];
	enabled: boolean;
	/** Gets every alert, unless a monitor picks its own channels or a rule says only. */
	isDefault: boolean;
	/** Also send recoveries. */
	sendRecovery: boolean;
	lastSentAt: string | null;
	lastError: string | null;
	createdAt: string;
};

export type RuleMatch = {
	sourceIds: string[];
	kinds: MonitorKind[];
	tags: string[];
	/** Name patterns ("jelly*"). */
	names: string[];
};

/** Alerts about monitors that match go to these channels too (or only, with `exclusive`), and remind on the rule's schedule. */
export type Rule = {
	id: string;
	name: string;
	match: RuleMatch;
	channelIds: string[];
	exclusive: boolean;
	enabled: boolean;
	position: number;
	/** Remind every N minutes while a matching monitor stays down; 0: never. Null: leave it to the default. */
	reminderMin: number | null;
};

/* ---------- maintenance ---------- */

export type MaintenanceScope = { all: boolean; monitorIds: string[]; tags: string[]; sourceIds: string[] };

export type Maintenance = {
	id: string;
	title: string;
	scope: MaintenanceScope;
	/** once: start to end. daily/weekly: from `time` for `durationMin`, on `days` (0 = Sunday) for weekly. */
	repeat: 'once' | 'daily' | 'weekly';
	start: string | null;
	end: string | null;
	time: string | null;
	durationMin: number | null;
	days: number[];
	enabled: boolean;
	createdBy: string | null;
	createdAt: string;
	/** Computed: whether it's on now, and the next start. */
	active: boolean;
	nextStart: string | null;
};

/* ---------- status pages ---------- */

export type StatusPageGroup = { name: string; monitorIds: string[] };

export type StatusPage = {
	id: string;
	slug: string;
	title: string;
	description: string;
	groups: StatusPageGroup[];
	/** Show response times, and each monitor's address. */
	showDetails: boolean;
	published: boolean;
	createdAt: string;
};

/* ---------- settings ---------- */

export type Settings = {
	/** Defaults for new monitors. */
	intervalS: number;
	retries: number;
	timeoutS: number;
	/** Remind every N minutes while something stays down; 0: never. */
	reminderMin: number;
	/** Wait this long after something goes down before sending, so related alerts go out as one. */
	groupSeconds: number;
	/** Days to keep every check, and the hourly summaries charts and uptime use. */
	keepChecksDays: number;
	keepHourlyDays: number;
	/** Where people reach Vigil, for links in notifications. Blank: unknown. */
	publicUrl: string;
	/** A dead man's switch: Vigil calls this every minute, and that service alerts when it stops. */
	heartbeatUrl: string;
	heartbeatSeconds: number;
};

export type Activity = { id: number; at: string; actor: string | null; action: string; target: string | null; detail: string | null };
