import { Socket } from 'node:net';
import { spawn } from 'node:child_process';
import { Resolver } from 'node:dns/promises';
import type { MonitorConfig } from '#lib/types.ts';
import { netError } from './http.ts';
import type { CheckResult } from './index.ts';

export function checkTcp(cfg: MonitorConfig, timeoutS: number): Promise<CheckResult> {
	if (!cfg.host || !cfg.port) return Promise.resolve({ ok: false, message: 'No host or port' });
	const started = performance.now();
	return new Promise((resolve) => {
		const sock = new Socket();
		const done = (r: CheckResult) => {
			sock.destroy();
			resolve(r);
		};
		sock.setTimeout(timeoutS * 1000, () => done({ ok: false, message: `No answer in ${timeoutS}s` }));
		sock.once('error', (err) => done({ ok: false, message: netError(err) }));
		sock.connect(cfg.port!, cfg.host!, () => done({ ok: true, message: `Port ${cfg.port} open`, latencyMs: Math.round(performance.now() - started) }));
	});
}

/** The round trip from `ping`'s output ("time=12.3 ms"), in ms. */
export function pingTime(out: string): number | null {
	const m = /time[=<]\s*([\d.]+)\s*ms/i.exec(out);
	return m ? Math.round(Number(m[1])) : null;
}

/**
 * ICMP through the system's ping (busybox in the image). Docker lets unprivileged users ping
 * (net.ipv4.ping_group_range), so no extra capabilities are needed.
 */
export function checkPing(cfg: MonitorConfig, timeoutS: number): Promise<CheckResult> {
	const host = cfg.host?.trim();
	if (!host) return Promise.resolve({ ok: false, message: 'No host' });
	if (host.startsWith('-')) return Promise.resolve({ ok: false, message: 'Not a host name' });
	return new Promise((resolve) => {
		let out = '';
		const p = spawn('ping', ['-c', '1', '-W', String(Math.max(1, timeoutS)), host], { stdio: ['ignore', 'pipe', 'pipe'] });
		const kill = setTimeout(() => p.kill('SIGKILL'), (timeoutS + 2) * 1000);
		p.stdout.on('data', (b) => (out += b));
		p.stderr.on('data', (b) => (out += b));
		p.on('error', (err) => {
			clearTimeout(kill);
			resolve({ ok: false, message: (err as NodeJS.ErrnoException).code === 'ENOENT' ? 'ping is not installed here' : netError(err) });
		});
		p.on('close', (code) => {
			clearTimeout(kill);
			const ms = pingTime(out);
			if (code === 0) resolve({ ok: true, message: ms === null ? 'Reply' : `Reply in ${ms} ms`, latencyMs: ms });
			else if (/bad address|unknown host|not known|resolve/i.test(out)) resolve({ ok: false, message: `DNS: ${host} doesn't resolve` });
			else if (/permission denied|operation not permitted/i.test(out)) resolve({ ok: false, message: 'Not allowed to ping from this container (needs NET_RAW or ping_group_range)' });
			else resolve({ ok: false, message: `No reply in ${timeoutS}s` });
		});
	});
}

export async function checkDns(cfg: MonitorConfig, timeoutS: number): Promise<CheckResult> {
	const host = cfg.host?.trim();
	if (!host) return { ok: false, message: 'No name' };
	const type = cfg.recordType ?? 'A';
	const r = new Resolver({ timeout: timeoutS * 1000, tries: 1 });
	if (cfg.resolver?.trim()) {
		try {
			r.setServers(cfg.resolver.split(',').map((s) => s.trim()).filter(Boolean));
		} catch {
			return { ok: false, message: `Not a DNS server: ${cfg.resolver}` };
		}
	}
	const started = performance.now();
	let answers: string[];
	try {
		const raw = (await r.resolve(host, type)) as unknown[];
		answers = raw.map((a) => {
			if (typeof a === 'string') return a;
			if (Array.isArray(a)) return a.join('');
			const o = a as Record<string, unknown>;
			if ('exchange' in o) return `${o.priority} ${o.exchange}`;
			if ('name' in o && 'port' in o) return `${o.priority} ${o.weight} ${o.port} ${o.name}`;
			if ('value' in o) return `${o.tag ?? ''} ${o.value}`.trim();
			return JSON.stringify(a);
		});
	} catch (err) {
		const code = (err as NodeJS.ErrnoException).code;
		const msg = code === 'ENOTFOUND' || code === 'ENODATA' ? `No ${type} record for ${host}` : code === 'ETIMEOUT' ? `The resolver didn't answer in ${timeoutS}s` : netError(err);
		return { ok: false, message: msg, latencyMs: Math.round(performance.now() - started) };
	}
	const latencyMs = Math.round(performance.now() - started);
	const summary = answers.slice(0, 4).join(', ') + (answers.length > 4 ? ` +${answers.length - 4}` : '');
	if (cfg.expected?.trim() && !answers.some((a) => a.toLowerCase().includes(cfg.expected!.trim().toLowerCase()))) {
		return { ok: false, message: `${type}: ${summary || 'nothing'}, expected ${cfg.expected}`, latencyMs };
	}
	return { ok: true, message: `${type}: ${summary}`, latencyMs };
}
