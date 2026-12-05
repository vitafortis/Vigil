/**
 * HTTP(S) checks with node:http(s) rather than fetch: it can skip TLS verification per monitor,
 * and hands over the server's certificate for the expiry warning in the same request.
 */
import http from 'node:http';
import https from 'node:https';
import type { TLSSocket } from 'node:tls';
import type { MonitorConfig } from '#lib/types.ts';
import type { CheckResult } from './index.ts';

const MAX_BODY = 1024 * 1024;
const UA = `Vigil/${typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev'} (+https://github.com/vitafortis/vigil)`;

/** "200-399", "200,204", "2xx,301": whether `code` is one of them. Blank: 200–399. */
export function statusAccepted(code: number, spec: string | undefined): boolean {
	const parts = (spec ?? '').split(',').map((p) => p.trim().toLowerCase()).filter(Boolean);
	if (!parts.length) return code >= 200 && code < 400;
	return parts.some((p) => {
		const xx = /^([1-5])xx$/.exec(p);
		if (xx) return Math.floor(code / 100) === Number(xx[1]);
		const range = /^(\d{3})\s*-\s*(\d{3})$/.exec(p);
		if (range) return code >= Number(range[1]) && code <= Number(range[2]);
		return Number(p) === code;
	});
}

/** Follows "a.b[0].c" into parsed JSON. */
export function jsonAt(value: unknown, path: string): unknown {
	let cur = value;
	for (const part of path.replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean)) {
		if (cur === null || typeof cur !== 'object') return undefined;
		cur = (cur as Record<string, unknown>)[part];
	}
	return cur;
}

type Raw = { status: number; headers: http.IncomingHttpHeaders; body: string; cert: { expiresAt: string; issuer: string | null } | null };

function request(url: URL, cfg: MonitorConfig, timeoutMs: number, signal: AbortSignal): Promise<Raw> {
	return new Promise((resolve, reject) => {
		const lib = url.protocol === 'https:' ? https : http;
		const req = lib.request(
			url,
			{
				method: cfg.method ?? 'GET',
				headers: { 'user-agent': UA, accept: '*/*', ...(cfg.headers ?? {}) },
				rejectUnauthorized: !cfg.ignoreTls,
				timeout: timeoutMs,
				signal,
				// A fresh connection per check, so a dead server isn't hidden behind a kept-alive socket.
				agent: false
			},
			(res) => {
				let cert: Raw['cert'] = null;
				const sock = res.socket as TLSSocket;
				if (typeof sock.getPeerCertificate === 'function') {
					const c = sock.getPeerCertificate();
					if (c?.valid_to) cert = { expiresAt: new Date(c.valid_to).toISOString(), issuer: (c.issuer?.O as string | undefined) ?? (c.issuer?.CN as string | undefined) ?? null };
				}
				const chunks: Buffer[] = [];
				let size = 0;
				res.on('data', (b: Buffer) => {
					if (size < MAX_BODY) chunks.push(b);
					size += b.length;
				});
				res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString('utf8'), cert }));
				res.on('error', reject);
			}
		);
		req.on('timeout', () => req.destroy(Object.assign(new Error(`No answer in ${Math.round(timeoutMs / 1000)}s`), { code: 'TIMEOUT' })));
		req.on('error', reject);
		if (cfg.body && cfg.method && !['GET', 'HEAD'].includes(cfg.method)) req.write(cfg.body);
		req.end();
	});
}

/** What a network error means, in words. */
export function netError(err: unknown): string {
	const e = err as NodeJS.ErrnoException & { hostname?: string };
	switch (e?.code) {
		case 'ENOTFOUND':
		case 'EAI_AGAIN':
			return `DNS: ${e.hostname ?? 'the name'} doesn't resolve`;
		case 'ECONNREFUSED':
			return 'Connection refused';
		case 'ECONNRESET':
			return 'Connection reset';
		case 'EHOSTUNREACH':
		case 'ENETUNREACH':
			return 'Host unreachable';
		case 'ETIMEDOUT':
		case 'TIMEOUT':
			return e.message.startsWith('No answer') ? e.message : 'Timed out';
		case 'CERT_HAS_EXPIRED':
			return 'TLS certificate has expired';
		case 'DEPTH_ZERO_SELF_SIGNED_CERT':
		case 'SELF_SIGNED_CERT_IN_CHAIN':
			return 'TLS certificate is self-signed (turn on "Ignore TLS errors" if that\'s expected)';
		case 'ERR_TLS_CERT_ALTNAME_INVALID':
			return "TLS certificate doesn't match the name";
		case 'ABORT_ERR':
			return 'Cancelled';
	}
	return e?.message ?? String(err);
}

export async function checkHttp(cfg: MonitorConfig, timeoutS: number): Promise<CheckResult> {
	if (!cfg.url) return { ok: false, message: 'No URL' };
	let url: URL;
	try {
		url = new URL(cfg.url);
	} catch {
		return { ok: false, message: `Not a URL: ${cfg.url}` };
	}
	const deadline = AbortSignal.timeout(timeoutS * 1000 + 500);
	const started = performance.now();
	let res: Raw;
	let redirects = 0;
	let cert: Raw['cert'] = null;
	try {
		for (;;) {
			const left = Math.max(500, timeoutS * 1000 - (performance.now() - started));
			res = await request(url, cfg, left, deadline);
			// The certificate that matters is the first one: the monitored address's own.
			cert ??= res.cert;
			const loc = res.headers.location;
			if (res.status >= 300 && res.status < 400 && loc && redirects < (cfg.maxRedirects ?? 5) && !statusAccepted(res.status, cfg.acceptStatus || '200-299')) {
				url = new URL(loc, url);
				redirects++;
				continue;
			}
			break;
		}
	} catch (err) {
		return { ok: false, message: netError(err), latencyMs: Math.round(performance.now() - started) };
	}
	const latencyMs = Math.round(performance.now() - started);
	const base = { latencyMs, cert };
	if (!statusAccepted(res.status, cfg.acceptStatus)) return { ...base, ok: false, message: `HTTP ${res.status}${http.STATUS_CODES[res.status] ? ` ${http.STATUS_CODES[res.status]}` : ''}` };
	if (cfg.keyword) {
		const found = res.body.includes(cfg.keyword);
		if (found === !!cfg.keywordInvert) return { ...base, ok: false, message: cfg.keywordInvert ? `Found "${cfg.keyword}"` : `"${cfg.keyword}" not found` };
	}
	if (cfg.jsonPath) {
		let parsed: unknown;
		try {
			parsed = JSON.parse(res.body);
		} catch {
			return { ...base, ok: false, message: "The answer isn't JSON" };
		}
		const v = jsonAt(parsed, cfg.jsonPath);
		const got = typeof v === 'string' ? v : JSON.stringify(v);
		if (cfg.jsonExpected !== undefined && cfg.jsonExpected !== '' && got !== cfg.jsonExpected) return { ...base, ok: false, message: `${cfg.jsonPath} is ${got ?? 'missing'}, expected ${cfg.jsonExpected}` };
		if ((cfg.jsonExpected === undefined || cfg.jsonExpected === '') && v === undefined) return { ...base, ok: false, message: `${cfg.jsonPath} is missing` };
	}
	return { ...base, ok: true, message: `HTTP ${res.status}` };
}
