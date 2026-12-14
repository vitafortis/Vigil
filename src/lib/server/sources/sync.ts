/**
 * Discovery: asks each connection what exists, keeps one monitor per thing (created, renamed,
 * marked gone), links each to what it depends on, and keeps the latest state each reported in
 * memory for the checks to read. Arcane containers depend on their environment, environments on
 * the connection; compose projects (two or more containers) and grouping rules' groups roll up their containers; Pangolin resources on their sites and on the Arcane containers their targets
 * point at, so an outage is reported once, at its root.
 */
import { isIP } from 'node:net';
import type { GroupRule, Monitor, MonitorConfig, MonitorKind, Source } from '#lib/types.ts';
import { anyGlob, globMatch } from '#lib/glob.ts';
import { projectExternalId, projectOf } from '#lib/monitors.ts';
import { createMonitor, deleteMonitor, getSource, getSourceKey, listMonitors, listSources, logActivity, setSourceStatus, sourceMonitors, updateMonitor } from '../store.ts';
import { ArcaneClient, containerHealth, containerName, type ArcaneContainer } from './arcane.ts';
import { isHttpResource, PangolinClient, resourceUrl, SourceError, type PangolinResource, type PangolinSite } from './pangolin.ts';

/** What a connection said about one thing: up (true), down (false), or can't tell (null). */
export type ItemState = { ok: boolean | null; message: string };

type Snapshot = { at: number; ok: boolean; error: string | null; items: Map<string, ItemState> };

const snapshots = new Map<string, Snapshot>();
const running = new Map<string, Promise<SyncResult>>();
const lastStarted = new Map<string, number>();

export type SyncResult = { found: number; added: number; gone: number; error: string | null };

type Listener = (sourceId: string) => void;
const listeners: Listener[] = [];
/** Called after every sync, so the engine can evaluate that connection's monitors at once. */
export function onSynced(fn: Listener) {
	listeners.push(fn);
}

/** What the last sync said about a discovered monitor. */
export function discoveredState(m: Pick<Monitor, 'sourceId' | 'externalId' | 'kind'>): ItemState {
	const snap = m.sourceId ? snapshots.get(m.sourceId) : undefined;
	if (!snap) return { ok: null, message: 'Waiting for the first sync' };
	if (m.kind === 'connection') return snap.ok ? { ok: true, message: 'API reachable' } : { ok: false, message: snap.error ?? 'Sync failed' };
	if (!snap.ok) return { ok: null, message: `Can't ask the connection: ${snap.error ?? 'sync failed'}` };
	return snap.items.get(m.externalId ?? '') ?? { ok: null, message: 'Not listed by the connection' };
}

/** Syncs one connection; a sync already running for it is joined rather than started twice. */
export function syncSource(id: string): Promise<SyncResult> {
	const existing = running.get(id);
	if (existing) return existing;
	lastStarted.set(id, Date.now());
	const p = run(id).finally(() => running.delete(id));
	running.set(id, p);
	return p;
}

export const isSyncing = (id: string) => running.has(id);

/** Called every few seconds: syncs each connection whose interval has passed. */
export function syncDue() {
	for (const s of listSources()) {
		const last = lastStarted.get(s.id) ?? 0;
		if (Date.now() - last >= Math.max(15, s.config.syncSeconds) * 1000) void syncSource(s.id).catch(() => {});
	}
}

export function forgetSource(id: string) {
	snapshots.delete(id);
	lastStarted.delete(id);
}

async function run(id: string): Promise<SyncResult> {
	const source = getSource(id);
	if (!source) throw new SourceError('No such connection', 404);
	const key = getSourceKey(id);
	const ctx = new Discovery(source);
	try {
		if (!key) throw new SourceError('No API key');
		if (source.kind === 'pangolin') await syncPangolin(ctx, new PangolinClient({ baseUrl: source.config.url, orgId: source.config.orgId ?? '', apiKey: key }));
		else await syncArcane(ctx, new ArcaneClient({ baseUrl: source.config.url, apiKey: key }));
		const result = ctx.finish();
		snapshots.set(id, { at: Date.now(), ok: true, error: null, items: ctx.items });
		setSourceStatus(id, 'ok', null);
		if (result.added) logActivity('connection.discovered', { target: source.name, detail: `${result.added} new` });
		return { ...result, error: null };
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		const prev = snapshots.get(id);
		snapshots.set(id, { at: Date.now(), ok: false, error: message, items: prev?.items ?? new Map() });
		setSourceStatus(id, 'error', message);
		// The connection's own monitor still has to exist to say it's down.
		ctx.ensureConnection();
		return { found: 0, added: 0, gone: 0, error: message };
	} finally {
		for (const fn of listeners) fn(id);
	}
}

/** One sync's bookkeeping: which monitors it saw, created and should mark gone. */
class Discovery {
	items = new Map<string, ItemState>();
	existing: Map<string, Monitor>;
	private seen = new Set<string>();
	added = 0;
	/** Containers the sync could list, per environment; only those can be marked gone. */
	listedScopes = new Set<string>();
	connectionId: string | null = null;
	/** Groups (project external ids) whose members are deleted once gone. */
	forget = new Set<string>();
	/** Leftovers that aren't worth a monitor; any they had is deleted. */
	drop = new Set<string>();

	source: Source;
	constructor(source: Source) {
		this.source = source;
		this.existing = new Map(sourceMonitors(source.id).map((m) => [m.externalId ?? '', m]));
	}

	ensureConnection(): string {
		if (this.connectionId) return this.connectionId;
		this.connectionId = this.upsert('connection', 'api', this.source.name, { facts: { address: this.source.config.url }, alwaysOn: true });
		return this.connectionId;
	}

	/** Creates or refreshes the monitor for `externalId`; returns its id. */
	upsert(
		kind: MonitorKind,
		externalId: string,
		name: string,
		opts: { facts?: Record<string, string>; dependsOn?: string[]; config?: MonitorConfig; tags?: string[]; alwaysOn?: boolean; retries?: number; ignored?: boolean; watched?: boolean }
	): string {
		this.seen.add(externalId);
		const m = this.existing.get(externalId);
		const cfg = this.source.config;
		if (m) {
			// Discovery owns the name, facts, dependencies and (for resources) the address; the rest is the user's.
			updateMonitor(m.id, {
				name,
				facts: opts.facts ?? {},
				dependsOn: opts.dependsOn ?? [],
				goneAt: null,
				...(opts.config?.url !== undefined ? { config: { ...m.config, url: opts.config.url } } : {})
			});
			return m.id;
		}
		const auto = opts.alwaysOn || opts.watched || cfg.autoMonitor;
		const created = createMonitor({
			name,
			kind,
			sourceId: this.source.id,
			externalId,
			discovered: true,
			config: opts.config ?? {},
			intervalS: kind === 'pangolin-resource' && cfg.checkPublic ? cfg.intervalS : Math.max(15, cfg.syncSeconds),
			retries: opts.retries ?? cfg.retries,
			timeoutS: 10,
			reminderMin: null,
			tags: [...new Set([...cfg.tags, ...(opts.tags ?? [])])],
			enabled: auto,
			dependsOn: opts.dependsOn ?? [],
			facts: opts.facts ?? {}
		});
		if (opts.ignored) updateMonitor(created.id, { enabled: false, ignored: true });
		this.existing.set(externalId, opts.ignored ? { ...created, enabled: false, ignored: true } : created);
		if (kind !== 'connection' && !opts.ignored) this.added++;
		return created.id;
	}

	/** Keeps an existing monitor from being marked gone without refreshing it. */
	keep(externalId: string) {
		if (this.existing.has(externalId)) this.seen.add(externalId);
	}

	/** Marks what wasn't seen as gone (or deletes it, for groups that forget); for containers and projects, only in environments that were listed. */
	finish(): Omit<SyncResult, 'error'> {
		let gone = 0;
		for (const [ext, m] of this.existing) {
			if (this.drop.has(ext)) {
				deleteMonitor(m.id);
				continue;
			}
			if (this.seen.has(ext) || m.goneAt) continue;
			if ((m.kind === 'arcane-container' || m.kind === 'arcane-project') && !this.listedScopes.has(ext.split(':')[1] ?? '')) continue;
			const group = projectOf(m);
			if (group && this.forget.has(group)) deleteMonitor(m.id);
			else updateMonitor(m.id, { goneAt: new Date().toISOString() });
			gone++;
		}
		return { found: this.seen.size - 1, added: this.added, gone };
	}
}

/* ---------- Pangolin ---------- */

async function syncPangolin(ctx: Discovery, client: PangolinClient) {
	const connection = ctx.ensureConnection();
	const [sites, resources] = await Promise.all([client.listSites(), client.listResources()]);
	const cfg = ctx.source.config;
	const siteIds = new Map<number, string>();
	const siteOnline = new Map<number, PangolinSite>();

	for (const site of sites) {
		if (anyGlob(cfg.exclude, site.name)) continue;
		siteOnline.set(site.siteId, site);
		// Local sites (on Pangolin's own server) have no tunnel to watch.
		if (site.type === 'local') continue;
		const ext = `site:${site.siteId}`;
		siteIds.set(site.siteId, ctx.upsert('pangolin-site', ext, site.name, {
			dependsOn: [connection],
			facts: compact({ type: site.type === 'newt' ? 'Newt tunnel' : site.type === 'wireguard' ? 'WireGuard' : site.type, address: site.address, newt: site.newtVersion })
		}));
		ctx.items.set(ext, site.online === false ? { ok: false, message: `${site.name} is offline in Pangolin` } : { ok: true, message: 'Online' });
	}

	const containers = containerIndex();
	for (const r of resources) {
		if (!r.enabled || anyGlob(cfg.exclude, r.name)) continue;
		const ext = `resource:${r.resourceId}`;
		const http = isHttpResource(r);
		const url = http ? resourceUrl(r) : null;
		const targets = (r.targets ?? []).filter((t) => t.enabled !== false);
		const deps = new Set<string>();
		const targetSites = new Set<number>([...targets.map((t) => t.siteId).filter((x): x is number => x != null), ...(r.sites ?? []).map((s) => s.siteId)]);
		for (const sid of targetSites) {
			const mid = siteIds.get(sid);
			if (mid) deps.add(mid);
		}
		for (const t of targets) for (const c of matchContainers(containers, t.ip, t.port)) deps.add(c);
		if (!deps.size) deps.add(connection);

		ctx.upsert('pangolin-resource', ext, r.name, {
			dependsOn: [...deps],
			config: { url: url ?? undefined, checkPublic: cfg.checkPublic ?? true, acceptStatus: cfg.acceptStatus || '200-399,401,403', maxRedirects: 0, ignoreTls: cfg.ignoreTls, certExpiryDays: 14 },
			facts: compact({
				address: url ?? (r.proxyPort ? `${r.mode ?? r.protocol ?? 'tcp'} :${r.proxyPort}` : undefined),
				targets: targets.map((t) => `${t.ip}:${t.port}`).join(', '),
				sites: [...targetSites].map((s) => siteOnline.get(s)?.name ?? `#${s}`).join(', '),
				'sign-in': r.sso ? 'Pangolin SSO' : undefined,
				'health checks': targets.some((t) => t.hcEnabled) ? 'on' : 'off (Pangolin can only say the site is up; turn on target health checks for more)'
			})
		});
		ctx.items.set(ext, resourceState(r, targets, siteOnline));
	}
}

/** What Pangolin knows about a resource: its targets' health checks, and their sites' tunnels. */
export function resourceState(r: PangolinResource, targets: NonNullable<PangolinResource['targets']>, sites: Map<number, PangolinSite>): ItemState {
	const siteIds = [...new Set(targets.map((t) => t.siteId).filter((x): x is number => x != null))];
	const offline = siteIds.filter((s) => sites.get(s)?.online === false);
	if (siteIds.length && offline.length === siteIds.length) return { ok: false, message: `Site ${offline.map((s) => sites.get(s)?.name ?? s).join(', ')} offline` };
	if (!targets.length) return { ok: false, message: 'No enabled targets in Pangolin' };
	const checked = targets.filter((t) => t.hcEnabled && t.healthStatus && t.healthStatus !== 'unknown');
	const unhealthy = checked.filter((t) => t.healthStatus === 'unhealthy');
	if (r.health === 'unhealthy' || (checked.length && unhealthy.length === checked.length)) {
		return { ok: false, message: `Pangolin: ${unhealthy.length ? unhealthy.map((t) => `${t.ip}:${t.port}`).join(', ') : 'targets'} unhealthy` };
	}
	if (r.health === 'degraded' || unhealthy.length) return { ok: true, message: `Pangolin: degraded (${unhealthy.map((t) => `${t.ip}:${t.port}`).join(', ')} unhealthy)` };
	return { ok: true, message: checked.length ? 'Pangolin: healthy' : 'Pangolin: site online' };
}

/* ---------- Arcane ---------- */

async function syncArcane(ctx: Discovery, client: ArcaneClient) {
	const connection = ctx.ensureConnection();
	const cfg = ctx.source.config;
	const wanted = (cfg.environments ?? []).filter(Boolean);
	const envs = (await client.listEnvironments()).filter((e) => e.enabled !== false && (!wanted.length || wanted.includes(String(e.id))) && !anyGlob(cfg.exclude, e.name));

	await Promise.all(
		envs.map(async (env) => {
			const envExt = `env:${env.id}`;
			const envMonitor = ctx.upsert('arcane-environment', envExt, env.name, {
				dependsOn: [connection],
				facts: compact({ id: String(env.id), address: env.apiUrl, host: env.agentHost ?? undefined })
			});
			const online = env.status === 'online' || String(env.id) === '0';
			if (!online) {
				ctx.items.set(envExt, { ok: false, message: `${env.name} is ${env.status} in Arcane` });
				for (const [ext] of [...ctx.existing]) if (ext.startsWith(`ctr:${env.id}:`)) ctx.items.set(ext, { ok: null, message: `Environment ${env.name} is ${env.status}` });
				return;
			}
			let containers: ArcaneContainer[];
			try {
				containers = await client.listContainers(String(env.id));
			} catch (err) {
				ctx.items.set(envExt, { ok: false, message: `Couldn't list containers: ${err instanceof Error ? err.message : err}` });
				return;
			}
			ctx.items.set(envExt, { ok: true, message: `Online · ${containers.filter((c) => c.state === 'running').length}/${containers.length} running` });
			ctx.listedScopes.add(String(env.id));
			const skipProjects = cfg.exclude.filter((p) => /^\s*project:/i.test(p));
			const names = new Set(containers.map(containerName));
			const watched = containers.filter((c) => {
				if (isLeftover(c, names)) {
					ctx.drop.add(`ctr:${env.id}:${containerName(c)}`);
					return false;
				}
				const labels = c.labels ?? {};
				const project = labels['com.docker.compose.project'];
				return labels['vigil.ignore'] !== 'true' && !anyGlob(cfg.exclude, containerName(c)) && !(project && anyGlob(skipProjects, `project:${project}`));
			});
			// Each container's group: the first grouping rule it matches, else its compose project.
			const rules = cfg.groups ?? [];
			const groupOfC = new Map(watched.map((c) => [c, groupOf(rules, c)]));
			// A compose project of two or more containers gets a monitor of its own: up, partial or down.
			// A rule's group gets one from its first member, and keeps it while it's empty.
			const sizes = new Map<string, number>();
			const ruled = new Map<string, GroupRule>();
			for (const g of groupOfC.values()) {
				if (!g) continue;
				sizes.set(g.name, (sizes.get(g.name) ?? 0) + 1);
				if (g.rule) ruled.set(g.name, g.rule);
			}
			const ignoredProjects = new Set<string>();
			const watchedProjects = new Set<string>();
			for (const rule of rules) {
				const ext = projectExternalId(String(env.id), rule.name);
				if (rule.forgetGone) ctx.forget.add(ext);
				if (!sizes.has(rule.name)) ctx.keep(ext);
			}
			for (const [project, n] of sizes) {
				const rule = ruled.get(project);
				if (n < 2 && !rule) continue;
				const ext = projectExternalId(String(env.id), project);
				ctx.upsert('arcane-project', ext, project, {
					dependsOn: [envMonitor],
					// Its containers wait out their own retries; once one is down, the project is.
					retries: 1,
					facts: compact({ environment: env.name, containers: String(n), 'grouped by': rule ? (rule.match.length ? `rule: ${rule.match.join(', ')}` : 'label vigil.group') : undefined })
				});
				const pm = ctx.existing.get(ext);
				if (pm?.ignored) ignoredProjects.add(project);
				else if (pm?.enabled) watchedProjects.add(project);
			}
			for (const c of watched) {
				const name = containerName(c);
				const labels = c.labels ?? {};
				const ext = `ctr:${env.id}:${name}`;
				const compose = labels['com.docker.compose.project'];
				const project = groupOfC.get(c)?.name;
				ctx.upsert('arcane-container', ext, name, {
					// Ignoring a project ignores the containers added to it later too; watching one watches them.
					ignored: !!project && ignoredProjects.has(project),
					watched: !!project && watchedProjects.has(project),
					dependsOn: [envMonitor],
					tags: (labels['vigil.tags'] ?? '').split(',').map((t) => t.trim()).filter(Boolean),
					facts: compact({
						environment: env.name,
						image: c.image,
						project,
						'compose project': compose !== project ? compose : undefined,
						service: labels['com.docker.compose.service'],
						ports: (c.ports ?? []).filter((p) => p.publicPort).map((p) => `${p.publicPort}→${p.privatePort}/${p.type}`).join(', '),
						addresses: containerAddresses(c, name).join(' ')
					})
				});
				const m = ctx.existing.get(ext);
				ctx.items.set(ext, containerHealth(c, { healthMatters: m?.config.healthMatters ?? true }));
			}
		})
	);
}

/**
 * A container's group: a `vigil.group` label, else the first rule it matches, else its compose
 * project. Rule patterns: a name glob, `image:<glob>` (with or without the tag), `label:key=value`
 * (`label:key` for any value).
 */
export function groupOf(rules: GroupRule[], c: Pick<ArcaneContainer, 'names' | 'image' | 'labels'> & { id?: string }): { name: string; rule: GroupRule | null } | null {
	const labels = c.labels ?? {};
	const label = labels['vigil.group']?.trim();
	if (label) return { name: label, rule: rules.find((r) => r.name === label) ?? { name: label, match: [], forgetGone: false } };
	const name = containerName(c as ArcaneContainer);
	const image = c.image ?? '';
	const matches = (p: string) => {
		const t = p.trim();
		if (/^image:/i.test(t)) {
			const g = t.slice(6).trim();
			return globMatch(g, image) || globMatch(g, image.replace(/[:@][^/]*$/, ''));
		}
		if (/^label:/i.test(t)) {
			const [k, ...v] = t.slice(6).split('=');
			const key = k.trim();
			return key in labels && (!v.length || globMatch(v.join('='), labels[key]));
		}
		return globMatch(t, name);
	};
	const rule = rules.find((r) => r.match.some(matches));
	if (rule) return { name: rule.name, rule };
	const project = labels['com.docker.compose.project'];
	return project ? { name: project, rule: null } : null;
}

/** Names and addresses a Pangolin target could use for this container: its name, aliases, IPs and published ports. */
export function containerAddresses(c: ArcaneContainer, name: string): string[] {
	const out = new Set<string>([name.toLowerCase()]);
	for (const n of c.names ?? []) out.add(n.replace(/^\//, '').toLowerCase());
	const service = c.labels?.['com.docker.compose.service'];
	if (service) out.add(service.toLowerCase());
	for (const net of Object.values(c.networkSettings?.networks ?? {})) {
		const ip = net.ipAddress ?? net.IPAddress;
		if (ip) out.add(ip);
		for (const a of net.aliases ?? []) out.add(a.toLowerCase());
	}
	for (const p of c.ports ?? []) if (p.publicPort) out.add(`:${p.publicPort}`);
	return [...out];
}

type ContainerRef = { id: string; addresses: Set<string> };

function containerIndex(): ContainerRef[] {
	return listMonitors()
		.filter((m) => m.kind === 'arcane-container' && !m.goneAt && m.facts.addresses)
		.map((m) => ({ id: m.id, addresses: new Set(m.facts.addresses.split(' ')) }));
}

/**
 * The containers a target (ip:port) reaches: by container name, alias or IP on a Docker network
 * (Newt in the same Docker network), else by published port when the target is a host address
 * and exactly one container publishes it.
 */
/**
 * Compose renames a container to `<12 hex>_<name>` while it recreates it; when that fails, the
 * renamed one stays behind, never started. It isn't down, it's debris: `docker rm` it.
 */
export function isLeftover(c: ArcaneContainer, names: Set<string>): boolean {
	const m = /^[0-9a-f]{12}_(.+)$/.exec(containerName(c));
	return !!m && c.state !== 'running' && names.has(m[1]);
}

export function matchContainers(containers: ContainerRef[], ip: string, port: number): string[] {
	const host = ip.trim().toLowerCase();
	const named = containers.filter((c) => c.addresses.has(host));
	if (named.length) return named.map((c) => c.id);
	if (!isIP(host) && host !== 'localhost' && host !== 'host.docker.internal') return [];
	const byPort = containers.filter((c) => c.addresses.has(`:${port}`));
	return byPort.length === 1 ? [byPort[0].id] : [];
}

function compact(o: Record<string, string | undefined | null>): Record<string, string> {
	return Object.fromEntries(Object.entries(o).filter((e): e is [string, string] => !!e[1]));
}

/** Tries a connection's settings without saving anything: what it would find. */
export async function testSource(kind: Source['kind'], url: string, apiKey: string, orgId?: string): Promise<string> {
	if (kind === 'pangolin') {
		const c = new PangolinClient({ baseUrl: url, orgId: orgId ?? '', apiKey });
		const [sites, resources] = await Promise.all([c.listSites(), c.listResources()]);
		return `Found ${resources.length} resources on ${sites.length} sites`;
	}
	const c = new ArcaneClient({ baseUrl: url, apiKey });
	const envs = await c.listEnvironments();
	return `Found ${envs.length} environment${envs.length === 1 ? '' : 's'}: ${envs.map((e) => `${e.name} (${e.status})`).join(', ')}`;
}

/** Arcane's environments, for picking which to watch. */
export async function arcaneEnvironments(url: string, apiKey: string) {
	return (await new ArcaneClient({ baseUrl: url, apiKey }).listEnvironments()).map((e) => ({ id: String(e.id), name: e.name, status: e.status }));
}
