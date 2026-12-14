import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { chmodSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { config } from './config.ts';
import { decrypt, encrypt } from './crypto.ts';
import type {
	Activity,
	Beat,
	Channel,
	ChannelConfig,
	ChannelKind,
	ChannelSecrets,
	Maintenance,
	MaintenanceScope,
	Monitor,
	MonitorConfig,
	MonitorEvent,
	MonitorKind,
	MonitorStatus,
	Rule,
	RuleMatch,
	Settings,
	Source,
	SourceConfig,
	SourceKind,
	SourceStatus,
	StatusPage,
	StatusPageGroup,
	Uptime,
	User,
	UserRole,
	UserSource
} from '#lib/types.ts';

let handle: DatabaseSync | undefined;

/** Opens the store on first use, so importing this module (e.g. during build) has no side effects. */
function db(): DatabaseSync {
	if (handle) return handle;
	mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
	const dbPath = join(config.dataDir, 'vigil.db');
	handle = new DatabaseSync(dbPath);
	try {
		chmodSync(dbPath, 0o600);
	} catch {
		// Best effort — some mounted volumes don't support chmod.
	}
	handle.exec(`
		PRAGMA journal_mode = WAL;
		PRAGMA synchronous = NORMAL;
		PRAGMA foreign_keys = ON;

		CREATE TABLE IF NOT EXISTS users (
			id TEXT PRIMARY KEY,
			email TEXT NOT NULL UNIQUE COLLATE NOCASE,
			name TEXT,
			role TEXT NOT NULL DEFAULT 'admin',
			source TEXT NOT NULL DEFAULT 'local',
			role_pinned INTEGER NOT NULL DEFAULT 0,
			role_rule TEXT,
			sso_subject TEXT UNIQUE,
			password_hash TEXT,
			created_at TEXT NOT NULL,
			last_login_at TEXT
		);

		CREATE TABLE IF NOT EXISTS auth_sessions (
			token_hash TEXT PRIMARY KEY,
			user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
			expires_at INTEGER NOT NULL
		);

		CREATE TABLE IF NOT EXISTS kv (
			key TEXT PRIMARY KEY,
			value TEXT NOT NULL
		);

		CREATE TABLE IF NOT EXISTS sources (
			id TEXT PRIMARY KEY,
			name TEXT NOT NULL,
			kind TEXT NOT NULL,
			config TEXT NOT NULL DEFAULT '{}',
			secret TEXT,
			status TEXT NOT NULL DEFAULT 'unknown',
			last_error TEXT,
			synced_at TEXT,
			created_at TEXT NOT NULL
		);

		CREATE TABLE IF NOT EXISTS monitors (
			id TEXT PRIMARY KEY,
			name TEXT NOT NULL,
			kind TEXT NOT NULL,
			source_id TEXT REFERENCES sources(id) ON DELETE CASCADE,
			external_id TEXT,
			config TEXT NOT NULL DEFAULT '{}',
			interval_s INTEGER NOT NULL DEFAULT 60,
			retries INTEGER NOT NULL DEFAULT 3,
			timeout_s INTEGER NOT NULL DEFAULT 10,
			reminder_min INTEGER,
			tags TEXT NOT NULL DEFAULT '[]',
			enabled INTEGER NOT NULL DEFAULT 1,
			ignored INTEGER NOT NULL DEFAULT 0,
			depends_on TEXT NOT NULL DEFAULT '[]',
			discovered INTEGER NOT NULL DEFAULT 0,
			gone_at TEXT,
			status TEXT NOT NULL DEFAULT 'unknown',
			status_since TEXT,
			cause_id TEXT,
			last_check_at TEXT,
			last_latency_ms INTEGER,
			last_message TEXT,
			failures INTEGER NOT NULL DEFAULT 0,
			notified_at TEXT,
			cert TEXT,
			facts TEXT NOT NULL DEFAULT '{}',
			created_at TEXT NOT NULL,
			UNIQUE (source_id, external_id)
		);

		-- Every check, kept for keepChecksDays. s: 1 up, 0 down, 2 pending, 3 maintenance, 4 partial (counts as up).
		CREATE TABLE IF NOT EXISTS beats (
			monitor_id TEXT NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
			at INTEGER NOT NULL,
			s INTEGER NOT NULL,
			ms INTEGER,
			msg TEXT
		);
		CREATE INDEX IF NOT EXISTS beats_monitor_at ON beats(monitor_id, at);
		CREATE INDEX IF NOT EXISTS beats_at ON beats(at);

		-- Per monitor and hour: what charts and uptime over days use, kept for keepHourlyDays.
		CREATE TABLE IF NOT EXISTS hourly (
			monitor_id TEXT NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
			hour INTEGER NOT NULL,
			up INTEGER NOT NULL DEFAULT 0,
			down INTEGER NOT NULL DEFAULT 0,
			ms_sum INTEGER NOT NULL DEFAULT 0,
			ms_n INTEGER NOT NULL DEFAULT 0,
			PRIMARY KEY (monitor_id, hour)
		);

		CREATE TABLE IF NOT EXISTS events (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			monitor_id TEXT NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
			at TEXT NOT NULL,
			from_status TEXT NOT NULL,
			to_status TEXT NOT NULL,
			message TEXT,
			cause_id TEXT,
			duration_s INTEGER
		);
		CREATE INDEX IF NOT EXISTS events_monitor ON events(monitor_id, id);

		CREATE TABLE IF NOT EXISTS channels (
			id TEXT PRIMARY KEY,
			name TEXT NOT NULL,
			kind TEXT NOT NULL,
			config TEXT NOT NULL DEFAULT '{}',
			secret TEXT,
			enabled INTEGER NOT NULL DEFAULT 1,
			is_default INTEGER NOT NULL DEFAULT 1,
			send_recovery INTEGER NOT NULL DEFAULT 1,
			last_sent_at TEXT,
			last_error TEXT,
			created_at TEXT NOT NULL
		);

		CREATE TABLE IF NOT EXISTS rules (
			id TEXT PRIMARY KEY,
			name TEXT NOT NULL,
			match TEXT NOT NULL DEFAULT '{}',
			channel_ids TEXT NOT NULL DEFAULT '[]',
			exclusive INTEGER NOT NULL DEFAULT 0,
			enabled INTEGER NOT NULL DEFAULT 1,
			position INTEGER NOT NULL DEFAULT 0,
			reminder_min INTEGER
		);

		CREATE TABLE IF NOT EXISTS maintenance (
			id TEXT PRIMARY KEY,
			title TEXT NOT NULL,
			scope TEXT NOT NULL DEFAULT '{}',
			repeat TEXT NOT NULL DEFAULT 'once',
			start TEXT,
			end TEXT,
			time TEXT,
			duration_min INTEGER,
			days TEXT NOT NULL DEFAULT '[]',
			enabled INTEGER NOT NULL DEFAULT 1,
			created_by TEXT,
			created_at TEXT NOT NULL
		);

		CREATE TABLE IF NOT EXISTS status_pages (
			id TEXT PRIMARY KEY,
			slug TEXT NOT NULL UNIQUE,
			title TEXT NOT NULL,
			description TEXT NOT NULL DEFAULT '',
			groups TEXT NOT NULL DEFAULT '[]',
			show_details INTEGER NOT NULL DEFAULT 0,
			published INTEGER NOT NULL DEFAULT 1,
			created_at TEXT NOT NULL
		);

		CREATE TABLE IF NOT EXISTS activity (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			at TEXT NOT NULL,
			actor TEXT,
			action TEXT NOT NULL,
			target TEXT,
			detail TEXT
		);
		CREATE INDEX IF NOT EXISTS activity_at ON activity(at);
	`);
	addColumn('rules', 'reminder_min', 'INTEGER');
	moveChatWebhooks();
	return handle;
}

/** Adds a column a newer version needs to a table an older one created. */
function addColumn(table: string, column: string, type: string) {
	const cols = db().prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
	if (!cols.some((c) => c.name === column)) db().exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
}

/** Slack, Discord and Teams webhook URLs used to be kept encrypted; they're plain settings now. */
function moveChatWebhooks() {
	const rows = db().prepare("SELECT id, config FROM channels WHERE kind IN ('slack', 'discord', 'teams') AND secret IS NOT NULL").all() as { id: string; config: string }[];
	for (const r of rows) {
		const config = parse<ChannelConfig>(r.config, {});
		const { webhook, ...rest } = getChannelSecrets(r.id);
		if (!webhook) continue;
		db().prepare('UPDATE channels SET config = ?, secret = ? WHERE id = ?').run(JSON.stringify({ ...config, url: config.url ?? webhook }), sealChannel(r.id, rest), r.id);
	}
}

const now = () => new Date().toISOString();
const parse = <T>(s: unknown, fallback: T): T => {
	try {
		return typeof s === 'string' ? (JSON.parse(s) as T) : fallback;
	} catch {
		return fallback;
	}
};

/** Runs `fn` in one transaction. */
export function tx<T>(fn: () => T): T {
	const d = db();
	d.exec('BEGIN');
	try {
		const out = fn();
		d.exec('COMMIT');
		return out;
	} catch (err) {
		d.exec('ROLLBACK');
		throw err;
	}
}

/* ---------- key/value settings ---------- */

export function getKv<T>(key: string, fallback: T): T {
	const row = db().prepare('SELECT value FROM kv WHERE key = ?').get(key) as { value: string } | undefined;
	return row ? parse(row.value, fallback) : fallback;
}

export function setKv(key: string, value: unknown) {
	db().prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(value));
}

export function defaultSettings(): Settings {
	return {
		intervalS: 60,
		retries: 3,
		timeoutS: 10,
		reminderMin: 240,
		groupSeconds: 20,
		keepChecksDays: 30,
		keepHourlyDays: 365,
		publicUrl: '',
		heartbeatUrl: '',
		heartbeatSeconds: 60
	};
}

export function getSettings(): Settings {
	return { ...defaultSettings(), ...getKv<Partial<Settings>>('settings', {}) };
}

export function saveSettings(s: Settings) {
	setKv('settings', s);
}

/* ---------- users and sign-in ---------- */

type UserRowDb = {
	id: string;
	email: string;
	name: string | null;
	role: string;
	source: string;
	role_pinned: number;
	role_rule: string | null;
	has_password: number;
	created_at: string;
	last_login_at: string | null;
};
const toUser = (r: UserRowDb): User => ({
	id: r.id,
	email: r.email,
	name: r.name,
	role: r.role as UserRole,
	source: r.source as UserSource,
	rolePinned: !!r.role_pinned,
	roleRule: r.role_rule,
	hasPassword: !!r.has_password,
	createdAt: r.created_at,
	lastLoginAt: r.last_login_at
});
const USER_COLS = (p = '') =>
	`${p}id, ${p}email, ${p}name, ${p}role, ${p}source, ${p}role_pinned, ${p}role_rule, ${p}password_hash IS NOT NULL AS has_password, ${p}created_at, ${p}last_login_at`;

export function listUsers(): User[] {
	return (db().prepare(`SELECT ${USER_COLS()} FROM users ORDER BY created_at`).all() as UserRowDb[]).map(toUser);
}

export function getUser(id: string): User | undefined {
	const r = db().prepare(`SELECT ${USER_COLS()} FROM users WHERE id = ?`).get(id) as UserRowDb | undefined;
	return r && toUser(r);
}

export function countUsers(): number {
	return (db().prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n;
}

export function countAdmins(): number {
	return (db().prepare(`SELECT COUNT(*) AS n FROM users WHERE role = 'admin'`).get() as { n: number }).n;
}

export function findUserByEmail(email: string): User | undefined {
	const r = db().prepare(`SELECT ${USER_COLS()} FROM users WHERE email = ?`).get(email.trim()) as UserRowDb | undefined;
	return r && toUser(r);
}

export function getPasswordHash(userId: string): string | undefined {
	return (db().prepare('SELECT password_hash FROM users WHERE id = ?').get(userId) as { password_hash: string | null } | undefined)?.password_hash ?? undefined;
}

export function createUser(input: { email: string; name?: string | null; passwordHash: string | null; role?: UserRole; source?: UserSource }): User {
	const id = randomUUID();
	db()
		.prepare('INSERT INTO users (id, email, name, role, source, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
		.run(id, input.email.trim(), input.name ?? null, input.role ?? 'admin', input.source ?? 'local', input.passwordHash, now());
	return getUser(id)!;
}

export function updateUser(id: string, patch: { name?: string | null; email?: string; passwordHash?: string; role?: UserRole; rolePinned?: boolean }) {
	if (patch.name !== undefined) db().prepare('UPDATE users SET name = ? WHERE id = ?').run(patch.name, id);
	if (patch.email !== undefined) db().prepare('UPDATE users SET email = ? WHERE id = ?').run(patch.email.trim(), id);
	if (patch.passwordHash !== undefined) db().prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(patch.passwordHash, id);
	if (patch.role !== undefined) db().prepare('UPDATE users SET role = ? WHERE id = ?').run(patch.role, id);
	if (patch.rolePinned !== undefined) db().prepare('UPDATE users SET role_pinned = ? WHERE id = ?').run(patch.rolePinned ? 1 : 0, id);
}

/**
 * The user an SSO or proxy sign-in is for: found by provider subject, then email, or created.
 * Their role follows the sign-in rules at every sign-in, unless an admin set it by hand.
 */
export function upsertExternalUser(input: { email: string; name: string | null; source: 'oidc' | 'proxy'; role: UserRole; rule: string; subject?: string }): User {
	const d = db();
	const bySubject = input.subject ? (d.prepare('SELECT id FROM users WHERE sso_subject = ?').get(input.subject) as { id: string } | undefined) : undefined;
	const existing = bySubject ? getUser(bySubject.id) : findUserByEmail(input.email);
	if (!existing) {
		const id = randomUUID();
		d.prepare('INSERT INTO users (id, email, name, role, source, role_rule, sso_subject, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
			id,
			input.email.trim(),
			input.name,
			input.role,
			input.source,
			input.rule,
			input.subject ?? null,
			now()
		);
		return getUser(id)!;
	}
	if (input.subject && !bySubject) d.prepare('UPDATE users SET sso_subject = ? WHERE id = ?').run(input.subject, existing.id);
	if (input.name && !existing.name) d.prepare('UPDATE users SET name = ? WHERE id = ?').run(input.name, existing.id);
	// A local account keeps its role; the rules only manage the people they created.
	if (existing.source !== 'local' && !existing.rolePinned) {
		// Never demote the last admin by a rule change.
		const demotesLastAdmin = existing.role === 'admin' && input.role !== 'admin' && countAdmins() <= 1;
		if (!demotesLastAdmin) d.prepare('UPDATE users SET role = ?, role_rule = ? WHERE id = ?').run(input.role, input.rule, existing.id);
	}
	return getUser(existing.id)!;
}

export function deleteUser(id: string): boolean {
	return db().prepare('DELETE FROM users WHERE id = ?').run(id).changes > 0;
}

export function touchUserLogin(id: string) {
	db().prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(now(), id);
}

export function createAuthSession(tokenHash: string, userId: string, ttlMs: number) {
	db().prepare('DELETE FROM auth_sessions WHERE expires_at < ?').run(Date.now());
	db().prepare('INSERT INTO auth_sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(tokenHash, userId, Date.now() + ttlMs);
}

export function authSessionUser(tokenHash: string): User | undefined {
	const r = db()
		.prepare(`SELECT ${USER_COLS('u.')} FROM auth_sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?`)
		.get(tokenHash, Date.now()) as UserRowDb | undefined;
	return r && toUser(r);
}

export function deleteAuthSession(tokenHash: string) {
	db().prepare('DELETE FROM auth_sessions WHERE token_hash = ?').run(tokenHash);
}

export function deleteUserAuthSessions(userId: string, except?: string) {
	db().prepare('DELETE FROM auth_sessions WHERE user_id = ? AND token_hash != ?').run(userId, except ?? '');
}

/* ---------- connections (sources) ---------- */

type SourceRowDb = {
	id: string;
	name: string;
	kind: string;
	config: string;
	secret: string | null;
	status: string;
	last_error: string | null;
	synced_at: string | null;
	created_at: string;
	monitor_id: string | null;
	n_monitors: number;
	n_down: number;
	n_waiting: number;
	n_ignored: number;
};

const SOURCE_SELECT = `
	SELECT s.*,
		(SELECT id FROM monitors m WHERE m.source_id = s.id AND m.kind = 'connection') AS monitor_id,
		(SELECT COUNT(*) FROM monitors m WHERE m.source_id = s.id AND m.kind != 'connection' AND m.enabled = 1 AND m.gone_at IS NULL) AS n_monitors,
		(SELECT COUNT(*) FROM monitors m WHERE m.source_id = s.id AND m.status = 'down' AND m.enabled = 1 AND m.gone_at IS NULL AND m.cause_id IS NULL) AS n_down,
		(SELECT COUNT(*) FROM monitors m WHERE m.source_id = s.id AND m.enabled = 0 AND m.ignored = 0 AND m.gone_at IS NULL) AS n_waiting,
		(SELECT COUNT(*) FROM monitors m WHERE m.source_id = s.id AND m.ignored = 1) AS n_ignored
	FROM sources s`;

const toSource = (r: SourceRowDb): Source => ({
	id: r.id,
	name: r.name,
	kind: r.kind as SourceKind,
	config: parse<SourceConfig>(r.config, { url: '', syncSeconds: 60, autoMonitor: true, exclude: [], tags: [], intervalS: 60, retries: 3 }),
	hasKey: !!r.secret,
	status: r.status as SourceStatus,
	lastError: r.last_error,
	syncedAt: r.synced_at,
	createdAt: r.created_at,
	monitorId: r.monitor_id,
	counts: { monitors: r.n_monitors, down: r.n_down, waiting: r.n_waiting, ignored: r.n_ignored }
});

export function listSources(): Source[] {
	return (db().prepare(`${SOURCE_SELECT} ORDER BY s.created_at`).all() as SourceRowDb[]).map(toSource);
}

export function getSource(id: string): Source | undefined {
	const r = db().prepare(`${SOURCE_SELECT} WHERE s.id = ?`).get(id) as SourceRowDb | undefined;
	return r && toSource(r);
}

/** The connection's API key, decrypted. */
export function getSourceKey(id: string): string | undefined {
	const r = db().prepare('SELECT secret FROM sources WHERE id = ?').get(id) as { secret: string | null } | undefined;
	if (!r?.secret) return undefined;
	try {
		return decrypt(r.secret, `source:${id}`);
	} catch {
		return undefined;
	}
}

export function createSource(input: { name: string; kind: SourceKind; config: SourceConfig; apiKey: string | null }): Source {
	const id = randomUUID();
	db()
		.prepare('INSERT INTO sources (id, name, kind, config, secret, created_at) VALUES (?, ?, ?, ?, ?, ?)')
		.run(id, input.name, input.kind, JSON.stringify(input.config), input.apiKey ? encrypt(input.apiKey, `source:${id}`) : null, now());
	return getSource(id)!;
}

/** An API key left out (undefined) keeps the stored one; an empty string clears it. */
export function updateSource(id: string, patch: { name?: string; config?: SourceConfig; apiKey?: string }) {
	if (patch.name !== undefined) db().prepare('UPDATE sources SET name = ? WHERE id = ?').run(patch.name, id);
	if (patch.config !== undefined) db().prepare('UPDATE sources SET config = ? WHERE id = ?').run(JSON.stringify(patch.config), id);
	if (patch.apiKey !== undefined) db().prepare('UPDATE sources SET secret = ? WHERE id = ?').run(patch.apiKey ? encrypt(patch.apiKey, `source:${id}`) : null, id);
}

export function setSourceStatus(id: string, status: SourceStatus, error: string | null) {
	db()
		.prepare(`UPDATE sources SET status = ?, last_error = ?${status === 'ok' ? ', synced_at = ?' : ''} WHERE id = ?`)
		.run(...([status, error, ...(status === 'ok' ? [now()] : []), id] as SQLInputValue[]));
}

export function deleteSource(id: string): boolean {
	return db().prepare('DELETE FROM sources WHERE id = ?').run(id).changes > 0;
}

/* ---------- monitors ---------- */

type MonitorRowDb = {
	id: string;
	name: string;
	kind: string;
	source_id: string | null;
	external_id: string | null;
	config: string;
	interval_s: number;
	retries: number;
	timeout_s: number;
	reminder_min: number | null;
	tags: string;
	enabled: number;
	ignored: number;
	depends_on: string;
	discovered: number;
	gone_at: string | null;
	status: string;
	status_since: string | null;
	cause_id: string | null;
	last_check_at: string | null;
	last_latency_ms: number | null;
	last_message: string | null;
	failures: number;
	notified_at: string | null;
	cert: string | null;
	facts: string;
	created_at: string;
};

const toMonitor = (r: MonitorRowDb): Monitor => ({
	id: r.id,
	name: r.name,
	kind: r.kind as MonitorKind,
	sourceId: r.source_id,
	externalId: r.external_id,
	config: parse<MonitorConfig>(r.config, {}),
	intervalS: r.interval_s,
	retries: r.retries,
	timeoutS: r.timeout_s,
	reminderMin: r.reminder_min,
	tags: parse<string[]>(r.tags, []),
	enabled: !!r.enabled,
	ignored: !!r.ignored,
	dependsOn: parse<string[]>(r.depends_on, []),
	discovered: !!r.discovered,
	goneAt: r.gone_at,
	status: r.status as MonitorStatus,
	statusSince: r.status_since,
	causeId: r.cause_id,
	lastCheckAt: r.last_check_at,
	lastLatencyMs: r.last_latency_ms,
	lastMessage: r.last_message,
	failures: r.failures,
	notifiedAt: r.notified_at,
	cert: parse(r.cert, null),
	facts: parse<Record<string, string>>(r.facts, {}),
	createdAt: r.created_at
});

export function listMonitors(): Monitor[] {
	return (db().prepare('SELECT * FROM monitors ORDER BY name COLLATE NOCASE').all() as MonitorRowDb[]).map(toMonitor);
}

export function getMonitor(id: string): Monitor | undefined {
	const r = db().prepare('SELECT * FROM monitors WHERE id = ?').get(id) as MonitorRowDb | undefined;
	return r && toMonitor(r);
}

export function sourceMonitors(sourceId: string): Monitor[] {
	return (db().prepare('SELECT * FROM monitors WHERE source_id = ? ORDER BY name COLLATE NOCASE').all(sourceId) as MonitorRowDb[]).map(toMonitor);
}

export type MonitorInput = Pick<Monitor, 'name' | 'kind' | 'config' | 'intervalS' | 'retries' | 'timeoutS' | 'reminderMin' | 'tags' | 'enabled' | 'dependsOn'> &
	Partial<Pick<Monitor, 'sourceId' | 'externalId' | 'discovered' | 'facts'>>;

export function createMonitor(input: MonitorInput): Monitor {
	const id = randomUUID();
	db()
		.prepare(
			`INSERT INTO monitors (id, name, kind, source_id, external_id, config, interval_s, retries, timeout_s, reminder_min, tags, enabled, depends_on, discovered, facts, status, created_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
		)
		.run(
			id,
			input.name,
			input.kind,
			input.sourceId ?? null,
			input.externalId ?? null,
			JSON.stringify(input.config),
			input.intervalS,
			input.retries,
			input.timeoutS,
			input.reminderMin,
			JSON.stringify(input.tags),
			input.enabled ? 1 : 0,
			JSON.stringify(input.dependsOn),
			input.discovered ? 1 : 0,
			JSON.stringify(input.facts ?? {}),
			input.enabled ? 'unknown' : 'paused',
			now()
		);
	return getMonitor(id)!;
}

export function updateMonitor(id: string, patch: Partial<MonitorInput & Pick<Monitor, 'ignored' | 'goneAt'>>) {
	const cols: Record<string, (v: never) => SQLInputValue> = {
		name: (v: string) => v,
		config: (v: MonitorConfig) => JSON.stringify(v),
		intervalS: (v: number) => v,
		retries: (v: number) => v,
		timeoutS: (v: number) => v,
		reminderMin: (v: number | null) => v,
		tags: (v: string[]) => JSON.stringify(v),
		enabled: (v: boolean) => (v ? 1 : 0),
		ignored: (v: boolean) => (v ? 1 : 0),
		dependsOn: (v: string[]) => JSON.stringify(v),
		facts: (v: Record<string, string>) => JSON.stringify(v),
		goneAt: (v: string | null) => v
	};
	const sets: string[] = [];
	const args: SQLInputValue[] = [];
	for (const [k, v] of Object.entries(patch)) {
		const conv = cols[k];
		if (!conv || v === undefined) continue;
		sets.push(`${k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)} = ?`);
		args.push(conv(v as never));
	}
	if (!sets.length) return;
	db().prepare(`UPDATE monitors SET ${sets.join(', ')} WHERE id = ?`).run(...args, id);
}

export function deleteMonitor(id: string): boolean {
	const d = db();
	return tx(() => {
		// Nothing depends on a monitor that's gone.
		for (const r of d.prepare(`SELECT id, depends_on FROM monitors WHERE depends_on LIKE ?`).all(`%${id}%`) as { id: string; depends_on: string }[]) {
			d.prepare('UPDATE monitors SET depends_on = ? WHERE id = ?').run(JSON.stringify(parse<string[]>(r.depends_on, []).filter((x) => x !== id)), r.id);
		}
		return d.prepare('DELETE FROM monitors WHERE id = ?').run(id).changes > 0;
	});
}

/** The live state a check leaves behind. */
export function saveMonitorState(
	id: string,
	s: { status: MonitorStatus; statusSince: string | null; causeId: string | null; lastCheckAt: string | null; lastLatencyMs: number | null; lastMessage: string | null; failures: number }
) {
	db()
		.prepare('UPDATE monitors SET status = ?, status_since = ?, cause_id = ?, last_check_at = ?, last_latency_ms = ?, last_message = ?, failures = ? WHERE id = ?')
		.run(s.status, s.statusSince, s.causeId, s.lastCheckAt, s.lastLatencyMs, s.lastMessage, s.failures, id);
}

export function setNotified(id: string, at: string | null) {
	db().prepare('UPDATE monitors SET notified_at = ? WHERE id = ?').run(at, id);
}

export function saveMonitorCert(id: string, cert: Monitor['cert']) {
	db().prepare('UPDATE monitors SET cert = ? WHERE id = ?').run(cert ? JSON.stringify(cert) : null, id);
}

/* ---------- checks and history ---------- */

const HOUR = 3600_000;

export function addBeat(monitorId: string, beat: Beat) {
	const d = db();
	d.prepare('INSERT INTO beats (monitor_id, at, s, ms, msg) VALUES (?, ?, ?, ?, ?)').run(monitorId, beat.at, beat.s, beat.ms, beat.msg ?? null);
	// Maintenance counts for neither side of uptime.
	if (beat.s === 3) return;
	const up = beat.s === 0 ? 0 : 1;
	d.prepare(
		`INSERT INTO hourly (monitor_id, hour, up, down, ms_sum, ms_n) VALUES (?, ?, ?, ?, ?, ?)
		 ON CONFLICT(monitor_id, hour) DO UPDATE SET up = up + excluded.up, down = down + excluded.down, ms_sum = ms_sum + excluded.ms_sum, ms_n = ms_n + excluded.ms_n`
	).run(monitorId, Math.floor(beat.at / HOUR) * HOUR, up, 1 - up, beat.ms ?? 0, beat.ms == null ? 0 : 1);
}

/** The latest checks, oldest first. */
export function recentBeats(monitorId: string, limit = 50): Beat[] {
	const rows = db().prepare('SELECT at, s, ms, msg FROM beats WHERE monitor_id = ? ORDER BY at DESC LIMIT ?').all(monitorId, limit) as Beat[];
	return rows.reverse();
}

/** The latest `limit` checks of every monitor, in one query. */
export function recentBeatsAll(limit = 40): Map<string, Beat[]> {
	const rows = db()
		.prepare(
			`SELECT monitor_id, at, s, ms FROM (
				SELECT monitor_id, at, s, ms, ROW_NUMBER() OVER (PARTITION BY monitor_id ORDER BY at DESC) AS n FROM beats WHERE at > ?
			) WHERE n <= ? ORDER BY at`
		)
		.all(Date.now() - 2 * 86400_000, limit) as (Beat & { monitor_id: string })[];
	const out = new Map<string, Beat[]>();
	for (const r of rows) {
		const list = out.get(r.monitor_id) ?? [];
		list.push({ at: r.at, s: r.s, ms: r.ms });
		out.set(r.monitor_id, list);
	}
	return out;
}

export function beatsSince(monitorId: string, since: number): Beat[] {
	return db().prepare('SELECT at, s, ms, msg FROM beats WHERE monitor_id = ? AND at >= ? ORDER BY at').all(monitorId, since) as Beat[];
}

export type HourRow = { hour: number; up: number; down: number; avgMs: number | null };

export function hourlySince(monitorId: string, since: number): HourRow[] {
	const rows = db().prepare('SELECT hour, up, down, ms_sum, ms_n FROM hourly WHERE monitor_id = ? AND hour >= ? ORDER BY hour').all(monitorId, since) as {
		hour: number;
		up: number;
		down: number;
		ms_sum: number;
		ms_n: number;
	}[];
	return rows.map((r) => ({ hour: r.hour, up: r.up, down: r.down, avgMs: r.ms_n ? Math.round(r.ms_sum / r.ms_n) : null }));
}

/** Days (local midnight to midnight is close enough at this scale: UTC days) with up/down counts. */
export function dailySince(monitorIds: string[], since: number): Map<string, { day: number; up: number; down: number }[]> {
	const out = new Map<string, { day: number; up: number; down: number }[]>();
	if (!monitorIds.length) return out;
	const rows = db()
		.prepare(
			`SELECT monitor_id, (hour / 86400000) * 86400000 AS day, SUM(up) AS up, SUM(down) AS down FROM hourly
			 WHERE hour >= ? AND monitor_id IN (${monitorIds.map(() => '?').join(',')}) GROUP BY monitor_id, day ORDER BY day`
		)
		.all(since, ...monitorIds) as { monitor_id: string; day: number; up: number; down: number }[];
	for (const r of rows) {
		const list = out.get(r.monitor_id) ?? [];
		list.push({ day: r.day, up: r.up, down: r.down });
		out.set(r.monitor_id, list);
	}
	return out;
}

/** Share of checks that weren't down, over each window; null where there were none. */
export function uptimeFor(monitorIds: string[]): Map<string, Uptime> {
	const out = new Map<string, Uptime>();
	if (!monitorIds.length) return out;
	const t = Date.now();
	const windows = { h24: t - 86400_000, d7: t - 7 * 86400_000, d30: t - 30 * 86400_000, d90: t - 90 * 86400_000 };
	const rows = db()
		.prepare(
			`SELECT monitor_id,
				SUM(CASE WHEN hour >= ? THEN up END) AS u1, SUM(CASE WHEN hour >= ? THEN down END) AS d1,
				SUM(CASE WHEN hour >= ? THEN up END) AS u7, SUM(CASE WHEN hour >= ? THEN down END) AS d7,
				SUM(CASE WHEN hour >= ? THEN up END) AS u30, SUM(CASE WHEN hour >= ? THEN down END) AS d30,
				SUM(up) AS u90, SUM(down) AS d90
			 FROM hourly WHERE hour >= ? AND monitor_id IN (${monitorIds.map(() => '?').join(',')}) GROUP BY monitor_id`
		)
		.all(
			Math.floor(windows.h24 / HOUR) * HOUR,
			Math.floor(windows.h24 / HOUR) * HOUR,
			windows.d7,
			windows.d7,
			windows.d30,
			windows.d30,
			windows.d90,
			...monitorIds
		) as Record<string, number | null>[];
	const pct = (u: number | null, d: number | null) => (u || d ? (u ?? 0) / ((u ?? 0) + (d ?? 0)) : null);
	for (const r of rows) {
		out.set(r.monitor_id as unknown as string, { h24: pct(r.u1, r.d1), d7: pct(r.u7, r.d7), d30: pct(r.u30, r.d30), d90: pct(r.u90, r.d90) });
	}
	return out;
}

/** Drops checks and summaries older than the settings keep. */
export function pruneHistory(keepChecksDays: number, keepHourlyDays: number) {
	const d = db();
	d.prepare('DELETE FROM beats WHERE at < ?').run(Date.now() - keepChecksDays * 86400_000);
	d.prepare('DELETE FROM hourly WHERE hour < ?').run(Date.now() - keepHourlyDays * 86400_000);
	d.prepare('DELETE FROM events WHERE at < ?').run(new Date(Date.now() - keepHourlyDays * 86400_000).toISOString());
}

/* ---------- events ---------- */

type EventRowDb = {
	id: number;
	monitor_id: string;
	monitor_name?: string;
	at: string;
	from_status: string;
	to_status: string;
	message: string | null;
	cause_id: string | null;
	duration_s: number | null;
};
const toEvent = (r: EventRowDb): MonitorEvent => ({
	id: r.id,
	monitorId: r.monitor_id,
	monitorName: r.monitor_name,
	at: r.at,
	from: r.from_status as MonitorStatus,
	to: r.to_status as MonitorStatus,
	message: r.message,
	causeId: r.cause_id,
	durationS: r.duration_s
});

export function addEvent(e: Omit<MonitorEvent, 'id' | 'monitorName'>): MonitorEvent {
	const r = db()
		.prepare('INSERT INTO events (monitor_id, at, from_status, to_status, message, cause_id, duration_s) VALUES (?, ?, ?, ?, ?, ?, ?)')
		.run(e.monitorId, e.at, e.from, e.to, e.message, e.causeId, e.durationS);
	return { ...e, id: Number(r.lastInsertRowid) };
}

export function monitorEvents(monitorId: string, limit = 50): MonitorEvent[] {
	return (db().prepare('SELECT * FROM events WHERE monitor_id = ? ORDER BY id DESC LIMIT ?').all(monitorId, limit) as EventRowDb[]).map(toEvent);
}

/** Recent changes across every monitor: what's been happening. */
export function recentEvents(limit = 100, opts: { monitorIds?: string[]; since?: string } = {}): MonitorEvent[] {
	const where: string[] = [];
	const args: SQLInputValue[] = [];
	if (opts.monitorIds) {
		if (!opts.monitorIds.length) return [];
		where.push(`e.monitor_id IN (${opts.monitorIds.map(() => '?').join(',')})`);
		args.push(...opts.monitorIds);
	}
	if (opts.since) {
		where.push('e.at >= ?');
		args.push(opts.since);
	}
	return (
		db()
			.prepare(
				`SELECT e.*, m.name AS monitor_name FROM events e JOIN monitors m ON m.id = e.monitor_id ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY e.id DESC LIMIT ?`
			)
			.all(...args, limit) as EventRowDb[]
	).map(toEvent);
}

/* ---------- notification channels and rules ---------- */

type ChannelRowDb = {
	id: string;
	name: string;
	kind: string;
	config: string;
	secret: string | null;
	enabled: number;
	is_default: number;
	send_recovery: number;
	last_sent_at: string | null;
	last_error: string | null;
	created_at: string;
};

function readChannelSecrets(id: string, secret: string | null): ChannelSecrets {
	if (!secret) return {};
	try {
		return JSON.parse(decrypt(secret, `channel:${id}`)) as ChannelSecrets;
	} catch {
		return {};
	}
}

const toChannel = (r: ChannelRowDb): Channel => {
	const s = readChannelSecrets(r.id, r.secret);
	return {
		id: r.id,
		name: r.name,
		kind: r.kind as ChannelKind,
		config: parse<ChannelConfig>(r.config, {}),
		secrets: (Object.keys(s) as (keyof ChannelSecrets)[]).filter((k) => s[k]),
		enabled: !!r.enabled,
		isDefault: !!r.is_default,
		sendRecovery: !!r.send_recovery,
		lastSentAt: r.last_sent_at,
		lastError: r.last_error,
		createdAt: r.created_at
	};
};

export function listChannels(): Channel[] {
	return (db().prepare('SELECT * FROM channels ORDER BY created_at').all() as ChannelRowDb[]).map(toChannel);
}

export function getChannel(id: string): Channel | undefined {
	const r = db().prepare('SELECT * FROM channels WHERE id = ?').get(id) as ChannelRowDb | undefined;
	return r && toChannel(r);
}

export function getChannelSecrets(id: string): ChannelSecrets {
	const r = db().prepare('SELECT secret FROM channels WHERE id = ?').get(id) as { secret: string | null } | undefined;
	return readChannelSecrets(id, r?.secret ?? null);
}

export type ChannelInput = { name: string; kind: ChannelKind; config: ChannelConfig; secrets: ChannelSecrets; enabled: boolean; isDefault: boolean; sendRecovery: boolean };

const sealChannel = (id: string, s: ChannelSecrets) => (Object.values(s).some(Boolean) ? encrypt(JSON.stringify(s), `channel:${id}`) : null);

export function createChannel(input: ChannelInput): Channel {
	const id = randomUUID();
	db()
		.prepare('INSERT INTO channels (id, name, kind, config, secret, enabled, is_default, send_recovery, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
		.run(id, input.name, input.kind, JSON.stringify(input.config), sealChannel(id, input.secrets), input.enabled ? 1 : 0, input.isDefault ? 1 : 0, input.sendRecovery ? 1 : 0, now());
	return getChannel(id)!;
}

/** Secrets left out (undefined) keep their stored value; an empty string clears one. */
export function updateChannel(id: string, patch: Partial<ChannelInput>) {
	const d = db();
	if (patch.name !== undefined) d.prepare('UPDATE channels SET name = ? WHERE id = ?').run(patch.name, id);
	if (patch.config !== undefined) d.prepare('UPDATE channels SET config = ? WHERE id = ?').run(JSON.stringify(patch.config), id);
	if (patch.enabled !== undefined) d.prepare('UPDATE channels SET enabled = ? WHERE id = ?').run(patch.enabled ? 1 : 0, id);
	if (patch.isDefault !== undefined) d.prepare('UPDATE channels SET is_default = ? WHERE id = ?').run(patch.isDefault ? 1 : 0, id);
	if (patch.sendRecovery !== undefined) d.prepare('UPDATE channels SET send_recovery = ? WHERE id = ?').run(patch.sendRecovery ? 1 : 0, id);
	if (patch.secrets !== undefined) {
		const merged: ChannelSecrets = { ...getChannelSecrets(id) };
		for (const [k, v] of Object.entries(patch.secrets)) if (v !== undefined) merged[k as keyof ChannelSecrets] = v || undefined;
		d.prepare('UPDATE channels SET secret = ? WHERE id = ?').run(sealChannel(id, merged), id);
	}
}

export function setChannelResult(id: string, error: string | null) {
	if (error) db().prepare('UPDATE channels SET last_error = ? WHERE id = ?').run(error, id);
	else db().prepare('UPDATE channels SET last_sent_at = ?, last_error = NULL WHERE id = ?').run(now(), id);
}

export function deleteChannel(id: string): boolean {
	return db().prepare('DELETE FROM channels WHERE id = ?').run(id).changes > 0;
}

type RuleRowDb = { id: string; name: string; match: string; channel_ids: string; exclusive: number; enabled: number; position: number; reminder_min: number | null };
const toRule = (r: RuleRowDb): Rule => ({
	id: r.id,
	name: r.name,
	match: { sourceIds: [], kinds: [], tags: [], names: [], ...parse<Partial<RuleMatch>>(r.match, {}) },
	channelIds: parse<string[]>(r.channel_ids, []),
	exclusive: !!r.exclusive,
	enabled: !!r.enabled,
	position: r.position,
	reminderMin: r.reminder_min
});

export function listRules(): Rule[] {
	return (db().prepare('SELECT * FROM rules ORDER BY position, name').all() as RuleRowDb[]).map(toRule);
}

export function getRule(id: string): Rule | undefined {
	const r = db().prepare('SELECT * FROM rules WHERE id = ?').get(id) as RuleRowDb | undefined;
	return r && toRule(r);
}

export function saveRule(input: Omit<Rule, 'id' | 'position'> & { id?: string }): Rule {
	const d = db();
	if (input.id && getRule(input.id)) {
		d.prepare('UPDATE rules SET name = ?, match = ?, channel_ids = ?, exclusive = ?, enabled = ?, reminder_min = ? WHERE id = ?').run(
			input.name,
			JSON.stringify(input.match),
			JSON.stringify(input.channelIds),
			input.exclusive ? 1 : 0,
			input.enabled ? 1 : 0,
			input.reminderMin,
			input.id
		);
		return getRule(input.id)!;
	}
	const id = randomUUID();
	const pos = (d.prepare('SELECT COALESCE(MAX(position), 0) + 1 AS p FROM rules').get() as { p: number }).p;
	d.prepare('INSERT INTO rules (id, name, match, channel_ids, exclusive, enabled, position, reminder_min) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
		id,
		input.name,
		JSON.stringify(input.match),
		JSON.stringify(input.channelIds),
		input.exclusive ? 1 : 0,
		input.enabled ? 1 : 0,
		pos,
		input.reminderMin
	);
	return getRule(id)!;
}

export function deleteRule(id: string): boolean {
	return db().prepare('DELETE FROM rules WHERE id = ?').run(id).changes > 0;
}

/* ---------- maintenance ---------- */

type MaintenanceRowDb = {
	id: string;
	title: string;
	scope: string;
	repeat: string;
	start: string | null;
	end: string | null;
	time: string | null;
	duration_min: number | null;
	days: string;
	enabled: number;
	created_by: string | null;
	created_at: string;
};

export type MaintenanceRow = Omit<Maintenance, 'active' | 'nextStart'>;

const toMaintenance = (r: MaintenanceRowDb): MaintenanceRow => ({
	id: r.id,
	title: r.title,
	scope: { all: false, monitorIds: [], tags: [], sourceIds: [], ...parse<Partial<MaintenanceScope>>(r.scope, {}) },
	repeat: r.repeat as Maintenance['repeat'],
	start: r.start,
	end: r.end,
	time: r.time,
	durationMin: r.duration_min,
	days: parse<number[]>(r.days, []),
	enabled: !!r.enabled,
	createdBy: r.created_by,
	createdAt: r.created_at
});

export function listMaintenance(): MaintenanceRow[] {
	return (db().prepare('SELECT * FROM maintenance ORDER BY created_at DESC').all() as MaintenanceRowDb[]).map(toMaintenance);
}

export function getMaintenance(id: string): MaintenanceRow | undefined {
	const r = db().prepare('SELECT * FROM maintenance WHERE id = ?').get(id) as MaintenanceRowDb | undefined;
	return r && toMaintenance(r);
}

export function saveMaintenance(input: Omit<MaintenanceRow, 'id' | 'createdAt'> & { id?: string }): MaintenanceRow {
	const d = db();
	const vals = [input.title, JSON.stringify(input.scope), input.repeat, input.start, input.end, input.time, input.durationMin, JSON.stringify(input.days), input.enabled ? 1 : 0];
	if (input.id && getMaintenance(input.id)) {
		d.prepare('UPDATE maintenance SET title = ?, scope = ?, repeat = ?, start = ?, end = ?, time = ?, duration_min = ?, days = ?, enabled = ? WHERE id = ?').run(...vals, input.id);
		return getMaintenance(input.id)!;
	}
	const id = randomUUID();
	d.prepare('INSERT INTO maintenance (title, scope, repeat, start, end, time, duration_min, days, enabled, id, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
		...vals,
		id,
		input.createdBy,
		now()
	);
	return getMaintenance(id)!;
}

export function deleteMaintenance(id: string): boolean {
	return db().prepare('DELETE FROM maintenance WHERE id = ?').run(id).changes > 0;
}

/* ---------- status pages ---------- */

type StatusPageRowDb = { id: string; slug: string; title: string; description: string; groups: string; show_details: number; published: number; created_at: string };
const toStatusPage = (r: StatusPageRowDb): StatusPage => ({
	id: r.id,
	slug: r.slug,
	title: r.title,
	description: r.description,
	groups: parse<StatusPageGroup[]>(r.groups, []),
	showDetails: !!r.show_details,
	published: !!r.published,
	createdAt: r.created_at
});

export function listStatusPages(): StatusPage[] {
	return (db().prepare('SELECT * FROM status_pages ORDER BY title').all() as StatusPageRowDb[]).map(toStatusPage);
}

export function getStatusPage(id: string): StatusPage | undefined {
	const r = db().prepare('SELECT * FROM status_pages WHERE id = ?').get(id) as StatusPageRowDb | undefined;
	return r && toStatusPage(r);
}

export function statusPageBySlug(slug: string): StatusPage | undefined {
	const r = db().prepare('SELECT * FROM status_pages WHERE slug = ?').get(slug) as StatusPageRowDb | undefined;
	return r && toStatusPage(r);
}

export function saveStatusPage(input: Omit<StatusPage, 'id' | 'createdAt'> & { id?: string }): StatusPage {
	const d = db();
	const vals = [input.slug, input.title, input.description, JSON.stringify(input.groups), input.showDetails ? 1 : 0, input.published ? 1 : 0];
	if (input.id && getStatusPage(input.id)) {
		d.prepare('UPDATE status_pages SET slug = ?, title = ?, description = ?, groups = ?, show_details = ?, published = ? WHERE id = ?').run(...vals, input.id);
		return getStatusPage(input.id)!;
	}
	const id = randomUUID();
	d.prepare('INSERT INTO status_pages (slug, title, description, groups, show_details, published, id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(...vals, id, now());
	return getStatusPage(id)!;
}

export function deleteStatusPage(id: string): boolean {
	return db().prepare('DELETE FROM status_pages WHERE id = ?').run(id).changes > 0;
}

/* ---------- activity ---------- */

export function logActivity(action: string, opts: { actor?: string | null; target?: string | null; detail?: string | null } = {}) {
	db()
		.prepare('INSERT INTO activity (at, actor, action, target, detail) VALUES (?, ?, ?, ?, ?)')
		.run(now(), opts.actor ?? null, action, opts.target ?? null, opts.detail ?? null);
	// Keep a year, at most 20k entries.
	db().prepare(`DELETE FROM activity WHERE at < ? OR id <= (SELECT MAX(id) - 20000 FROM activity)`).run(new Date(Date.now() - 365 * 86400_000).toISOString());
}

export function listActivity(limit = 200): Activity[] {
	return db().prepare('SELECT * FROM activity ORDER BY id DESC LIMIT ?').all(limit) as Activity[];
}
