import { json } from '@sveltejs/kit';
import { SourceError } from './sources/pangolin.ts';

export class BadRequest extends Error {}
export class NotFound extends Error {}
export class Conflict extends Error {}
export class Forbidden extends Error {}

/** Wraps an API handler so thrown errors become JSON responses with useful messages. */
export function handler<E>(fn: (event: E) => Promise<Response> | Response) {
	return async (event: E) => {
		try {
			return await fn(event);
		} catch (err) {
			if (err instanceof Response) return err;
			if (err instanceof BadRequest) return json({ message: err.message }, { status: 400 });
			if (err instanceof NotFound) return json({ message: err.message }, { status: 404 });
			if (err instanceof Conflict) return json({ message: err.message }, { status: 409 });
			if (err instanceof Forbidden) return json({ message: err.message }, { status: 403 });
			if (err && typeof err === 'object' && 'status' in err && 'location' in err) throw err;
			// A connection's own 401 isn't ours: answering 401 would send the browser to the sign-in page.
			if (err instanceof SourceError) return json({ message: err.message }, { status: err.status === 404 ? 404 : 502 });
			console.error('[vigil]', err);
			return json({ message: err instanceof Error ? err.message : String(err) }, { status: 500 });
		}
	};
}

/** Connections, notifications, people and settings are for admins (hooks.server.ts checks it too). */
export function requireAdmin(locals: App.Locals) {
	if (locals.user?.role !== 'admin') throw new Forbidden('Only an admin can change this');
}

/** Monitors, maintenance and status pages: admins and members. */
export function requireEditor(locals: App.Locals) {
	if (locals.user?.role !== 'admin' && locals.user?.role !== 'member') throw new Forbidden('You have view-only access to Vigil.');
}

export function bool(b: Record<string, unknown>, key: string, fallback: boolean): boolean {
	const v = b[key];
	return typeof v === 'boolean' ? v : fallback;
}

export function oneOf<T extends string>(b: Record<string, unknown>, key: string, values: readonly T[], fallback: T): T {
	const v = b[key];
	if (v === undefined || v === null || v === '') return fallback;
	if (typeof v !== 'string' || !values.includes(v as T)) throw new BadRequest(`"${key}" must be one of ${values.join(', ')}`);
	return v as T;
}

/** A string → string map from a JSON object (headers). */
export function stringMap(b: Record<string, unknown>, key: string): Record<string, string> {
	const v = b[key];
	if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
	const out: Record<string, string> = {};
	for (const [k, x] of Object.entries(v)) if (k.trim() && typeof x === 'string') out[k.trim()] = x;
	return out;
}

export function httpUrl(v: string | null, what = 'The address'): string | null {
	if (!v) return null;
	let u: URL;
	try {
		u = new URL(v);
	} catch {
		throw new BadRequest(`${what} isn't a URL`);
	}
	if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new BadRequest(`${what} starts with http:// or https://`);
	return v;
}

/** The request's JSON body as an object, or a 400. */
export async function body(request: Request): Promise<Record<string, unknown>> {
	const b = await request.json().catch(() => null);
	if (!b || typeof b !== 'object' || Array.isArray(b)) throw new BadRequest('Expected a JSON object');
	return b as Record<string, unknown>;
}

export function str(b: Record<string, unknown>, key: string, { required = false, max = 500 } = {}): string | null {
	const v = b[key];
	if (v === undefined || v === null || (typeof v === 'string' && !v.trim())) {
		if (required) throw new BadRequest(`"${key}" is required`);
		return null;
	}
	if (typeof v !== 'string') throw new BadRequest(`"${key}" must be a string`);
	if (v.length > max) throw new BadRequest(`"${key}" is too long`);
	return v.trim();
}

export function int(b: Record<string, unknown>, key: string, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}): number | null {
	const v = b[key];
	if (v === undefined || v === null || v === '') return null;
	const n = typeof v === 'number' ? v : Number(v);
	if (!Number.isInteger(n) || n < min || n > max) throw new BadRequest(`"${key}" must be a whole number from ${min} to ${max}`);
	return n;
}

/** A list from a JSON array or a comma/newline-separated string. */
export function list(b: Record<string, unknown>, key: string): string[] {
	const v = b[key];
	const items = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[\n,]/) : [];
	return items.map((x) => String(x).trim()).filter(Boolean).slice(0, 1000);
}
