/**
 * Arcane (getarcane.app) 3.x: environments are under /api/agents (/api/environments before 3.0),
 * the local one is "0". API keys (System → API Keys, `arc_…`) go in X-API-Key. Lists are
 * { success, data, pagination } and take `limit=-1` for everything.
 */
import { fetchError, SourceError } from './pangolin.ts';

export type ArcaneCreds = { baseUrl: string; apiKey: string };

export type ArcaneEnvironment = {
	id: string;
	name: string;
	apiUrl?: string;
	status: 'online' | 'offline' | 'error' | 'pending' | string;
	enabled: boolean;
	lastSeen?: string | null;
	agentHost?: string | null;
};

export type ArcanePort = { ip?: string; privatePort: number; publicPort?: number; type: string };

export type ArcaneContainer = {
	id: string;
	names: string[];
	image: string;
	/** running, exited, paused, restarting, created, dead. */
	state: string;
	/** Docker's words: "Up 3 hours (healthy)", "Exited (1) 2 minutes ago". */
	status: string;
	created: number;
	labels: Record<string, string> | null;
	ports: ArcanePort[] | null;
	networkSettings?: { networks?: Record<string, { ipAddress?: string; IPAddress?: string; aliases?: string[] | null }> };
};

export class ArcaneClient {
	private creds: ArcaneCreds;
	constructor(creds: ArcaneCreds) {
		this.creds = creds;
	}

	private async get<T>(path: string, params: Record<string, string | number> = {}): Promise<T> {
		const url = new URL(this.creds.baseUrl.replace(/\/+$/, '') + path);
		for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
		let res: Response;
		try {
			res = await fetch(url, { headers: { 'x-api-key': this.creds.apiKey, accept: 'application/json' }, signal: AbortSignal.timeout(20_000) });
		} catch (err) {
			throw fetchError(err, url.host);
		}
		const body = (await res.json().catch(() => null)) as { success?: boolean; data: T; message?: string; error?: string } | null;
		if (!res.ok || !body) {
			const why =
				res.status === 401 || res.status === 403
					? 'the API key was refused'
					: res.status === 404 && path.startsWith('/api/agents')
						? 'not found (Vigil needs Arcane 3.0 or newer)'
						: body?.message ?? body?.error ?? `HTTP ${res.status}`;
			throw new SourceError(`Arcane: ${why}`, res.status);
		}
		return body.data;
	}

	listEnvironments(): Promise<ArcaneEnvironment[]> {
		return this.get<ArcaneEnvironment[]>('/api/agents', { start: 0, limit: -1 });
	}

	listContainers(envId: string): Promise<ArcaneContainer[]> {
		return this.get<ArcaneContainer[]>(`/api/agents/${encodeURIComponent(envId)}/containers`, { start: 0, limit: -1, includeInternal: 'true' });
	}
}

export const containerName = (c: Pick<ArcaneContainer, 'names' | 'id'>) => (c.names?.[0] ?? c.id.slice(0, 12)).replace(/^\//, '');

/** What a container's state means for its monitor. */
export function containerHealth(c: Pick<ArcaneContainer, 'state' | 'status'>, opts: { healthMatters: boolean }): { ok: boolean; message: string } {
	const status = c.status || c.state;
	if (c.state === 'running') {
		if (opts.healthMatters && /\(unhealthy\)/i.test(c.status)) return { ok: false, message: `Unhealthy: ${status}` };
		return { ok: true, message: status };
	}
	if (c.state === 'restarting') return { ok: false, message: `Restarting (crash loop?): ${status}` };
	if (c.state === 'paused') return { ok: false, message: `Paused: ${status}` };
	return { ok: false, message: status ? `${status[0].toUpperCase()}${status.slice(1)}` : c.state };
}
