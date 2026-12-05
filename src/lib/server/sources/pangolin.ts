/**
 * The Pangolin Integration API (https://api.pangolin.net/v1 for Pangolin Cloud; /v1 on a
 * self-hosted server's integration port). Org-scoped keys, sent as `Bearer <id>.<secret>`; the
 * key needs the list resources, list targets and list sites permissions. Responses are wrapped
 * as { data, success, error, message, status }.
 */

export class SourceError extends Error {
	status: number;
	constructor(message: string, status = 0) {
		super(message);
		this.status = status;
	}
}

export type PangolinCreds = { baseUrl: string; orgId: string; apiKey: string };

export type PangolinHealth = 'healthy' | 'unhealthy' | 'unknown' | 'degraded';

export type PangolinTarget = {
	targetId: number;
	ip: string;
	port: number;
	enabled: boolean;
	siteId?: number;
	siteName?: string;
	hcEnabled?: boolean;
	healthStatus?: 'healthy' | 'unhealthy' | 'unknown' | null;
};

export type PangolinResource = {
	resourceId: number;
	niceId: string;
	name: string;
	ssl: boolean;
	fullDomain: string | null;
	proxyPort: number | null;
	enabled: boolean;
	/** http, tcp, udp, ssh, rdp, vnc, inference. Older servers said `http: true` instead. */
	mode?: string;
	http?: boolean;
	protocol?: string;
	health?: PangolinHealth;
	sso?: boolean;
	targets?: PangolinTarget[];
	sites?: { siteId: number; siteName: string; online?: boolean }[];
};

export type PangolinSite = { siteId: number; niceId: string; name: string; type: string; online?: boolean; address?: string; newtVersion?: string };

type Paged<K extends string, T> = { [P in K]: T[] } & { pagination: { total: number } };

/** Says what failed in words, including when it's the network. */
export function fetchError(err: unknown, where: string): SourceError {
	if (err instanceof SourceError) return err;
	const e = err as Error & { cause?: Error & { code?: string } };
	if (e?.name === 'TimeoutError') return new SourceError(`${where} didn't answer in time`);
	return new SourceError(`Couldn't reach ${where}: ${e?.cause?.code ?? e?.cause?.message ?? e?.message ?? String(err)}`);
}

export class PangolinClient {
	private creds: PangolinCreds;
	constructor(creds: PangolinCreds) {
		this.creds = creds;
	}

	private async get<T>(path: string, params: Record<string, string | number | undefined> = {}): Promise<T> {
		const url = new URL(this.creds.baseUrl.replace(/\/+$/, '') + path);
		for (const [k, v] of Object.entries(params)) if (v !== undefined) url.searchParams.set(k, String(v));
		let res: Response;
		try {
			res = await fetch(url, { headers: { authorization: `Bearer ${this.creds.apiKey}`, accept: 'application/json' }, signal: AbortSignal.timeout(20_000) });
		} catch (err) {
			throw fetchError(err, url.host);
		}
		const body = (await res.json().catch(() => null)) as { data: T; message?: string } | null;
		if (!res.ok || !body) {
			const why = res.status === 401 || res.status === 403 ? 'the API key was refused (check it, and that it may list resources, targets and sites)' : body?.message ?? `HTTP ${res.status}`;
			throw new SourceError(`Pangolin: ${why}`, res.status);
		}
		return body.data;
	}

	private org(p: string) {
		return `/org/${encodeURIComponent(this.creds.orgId)}${p}`;
	}

	getOrg() {
		return this.get<{ org: { orgId: string; name: string } }>(this.org(''));
	}

	listSites(): Promise<PangolinSite[]> {
		return this.pageAll<'sites', PangolinSite>(this.org('/sites'), 'sites');
	}

	listResources(): Promise<PangolinResource[]> {
		return this.pageAll<'resources', PangolinResource>(this.org('/resources'), 'resources');
	}

	private async pageAll<K extends string, T>(path: string, key: K): Promise<T[]> {
		const out: T[] = [];
		for (let page = 1; page < 200; page++) {
			const d = await this.get<Paged<K, T>>(path, { page, pageSize: 100 });
			out.push(...d[key]);
			if (d[key].length === 0 || out.length >= d.pagination.total) break;
		}
		return out;
	}
}

/** Whether a resource is a website (checked over HTTP) rather than a raw TCP/UDP port. */
export function isHttpResource(r: PangolinResource): boolean {
	if (r.mode) return r.mode === 'http';
	if (r.http !== undefined) return r.http;
	return r.protocol ? r.protocol === 'tcp' && !!r.fullDomain : !!r.fullDomain;
}

/** The address a resource is reached at from outside. */
export function resourceUrl(r: PangolinResource): string | null {
	if (!r.fullDomain) return null;
	return `${r.ssl === false ? 'http' : 'https'}://${r.fullDomain}`;
}
