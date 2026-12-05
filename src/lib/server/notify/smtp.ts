/**
 * A small SMTP client (node:net and node:tls, no dependencies): implicit TLS (465), STARTTLS
 * (587) or plain (25, a relay on the LAN), AUTH PLAIN or LOGIN, one message to several people.
 */
import net from 'node:net';
import tls from 'node:tls';
import { randomUUID } from 'node:crypto';

export type Mail = {
	host: string;
	port: number;
	security: 'tls' | 'starttls' | 'none';
	username?: string;
	password?: string;
	from: string;
	to: string[];
	subject: string;
	text: string;
	html?: string;
};

type Reply = { code: number; text: string };

class Conn {
	private buf = '';
	private waiting: ((r: Reply) => void) | null = null;
	private failed: Error | null = null;
	private onFail: ((e: Error) => void) | null = null;

	sock!: net.Socket;
	constructor(sock: net.Socket) {
		this.attach(sock);
	}

	attach(sock: net.Socket) {
		this.sock = sock;
		sock.setEncoding('utf8');
		sock.on('data', (d: string) => {
			this.buf += d;
			this.drain();
		});
		sock.on('error', (e) => this.fail(e));
		sock.on('close', () => this.fail(new Error('The mail server closed the connection')));
	}

	private fail(e: Error) {
		this.failed ??= e;
		this.onFail?.(e);
	}

	private drain() {
		if (!this.waiting) return;
		// A reply is complete at a line whose 4th character is a space ("250 OK"), after any "250-…" lines.
		const lines = this.buf.split('\r\n');
		for (let i = 0; i < lines.length - 1; i++) {
			if (/^\d{3} /.test(lines[i]) || /^\d{3}$/.test(lines[i])) {
				const text = lines.slice(0, i + 1).map((l) => l.slice(4)).join('\n');
				const code = Number(lines[i].slice(0, 3));
				this.buf = lines.slice(i + 1).join('\r\n');
				const w = this.waiting;
				this.waiting = null;
				w({ code, text });
				return;
			}
		}
	}

	read(timeoutMs = 20_000): Promise<Reply> {
		return new Promise((resolve, reject) => {
			if (this.failed) return reject(this.failed);
			const t = setTimeout(() => reject(new Error('The mail server stopped answering')), timeoutMs);
			this.onFail = (e) => {
				clearTimeout(t);
				reject(e);
			};
			this.waiting = (r) => {
				clearTimeout(t);
				this.onFail = null;
				resolve(r);
			};
			this.drain();
		});
	}

	async cmd(line: string, expect: number[], what = line.split(' ')[0]): Promise<Reply> {
		this.sock.write(`${line}\r\n`);
		const r = await this.read();
		if (!expect.includes(r.code)) throw new Error(`${what}: ${r.code} ${r.text.split('\n').pop()}`);
		return r;
	}
}

function connect(host: string, port: number, secure: boolean): Promise<net.Socket> {
	return new Promise((resolve, reject) => {
		const sock = secure ? tls.connect({ host, port, servername: net.isIP(host) ? undefined : host }) : net.connect({ host, port });
		sock.setTimeout(30_000, () => sock.destroy(new Error(`No answer from ${host}:${port}`)));
		sock.once(secure ? 'secureConnect' : 'connect', () => resolve(sock));
		sock.once('error', reject);
	});
}

/** "=?UTF-8?B?…?=" for headers that aren't plain ASCII. */
const header = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s).toString('base64')}?=`);
const b64lines = (s: string) => Buffer.from(s).toString('base64').replace(/.{76}/g, '$&\r\n');

export function buildMessage(m: Pick<Mail, 'from' | 'to' | 'subject' | 'text' | 'html'>): string {
	const domain = m.from.split('@')[1]?.replace(/>.*$/, '') || 'vigil.local';
	const head = [`From: ${m.from}`, `To: ${m.to.join(', ')}`, `Subject: ${header(m.subject)}`, `Date: ${new Date().toUTCString()}`, `Message-ID: <${randomUUID()}@${domain}>`, 'MIME-Version: 1.0'];
	if (!m.html) return [...head, 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', b64lines(m.text)].join('\r\n');
	const boundary = `vigil-${randomUUID()}`;
	return [
		...head,
		`Content-Type: multipart/alternative; boundary="${boundary}"`,
		'',
		`--${boundary}`,
		'Content-Type: text/plain; charset=utf-8',
		'Content-Transfer-Encoding: base64',
		'',
		b64lines(m.text),
		`--${boundary}`,
		'Content-Type: text/html; charset=utf-8',
		'Content-Transfer-Encoding: base64',
		'',
		b64lines(m.html),
		`--${boundary}--`
	].join('\r\n');
}

const address = (s: string) => /<([^>]+)>/.exec(s)?.[1] ?? s.trim();

export async function sendMail(m: Mail): Promise<void> {
	const sock = await connect(m.host, m.port, m.security === 'tls');
	const c = new Conn(sock);
	try {
		let r = await c.read();
		if (r.code !== 220) throw new Error(`Greeting: ${r.code} ${r.text}`);
		let ehlo = await c.cmd('EHLO vigil', [250]);
		if (m.security === 'starttls') {
			if (!/STARTTLS/i.test(ehlo.text)) throw new Error("The mail server doesn't offer STARTTLS");
			await c.cmd('STARTTLS', [220]);
			const secured = await new Promise<tls.TLSSocket>((resolve, reject) => {
				sock.removeAllListeners('data');
				sock.removeAllListeners('error');
				sock.removeAllListeners('close');
				const t = tls.connect({ socket: sock, servername: net.isIP(m.host) ? undefined : m.host }, () => resolve(t));
				t.once('error', reject);
			});
			c.attach(secured);
			ehlo = await c.cmd('EHLO vigil', [250]);
		}
		if (m.username) {
			const auth = /AUTH[ =]([^\n]*)/i.exec(ehlo.text)?.[1].toUpperCase() ?? 'PLAIN LOGIN';
			if (auth.includes('PLAIN') || !auth.includes('LOGIN')) {
				await c.cmd(`AUTH PLAIN ${Buffer.from(`\0${m.username}\0${m.password ?? ''}`).toString('base64')}`, [235], 'Sign-in');
			} else {
				await c.cmd('AUTH LOGIN', [334], 'Sign-in');
				await c.cmd(Buffer.from(m.username).toString('base64'), [334], 'Sign-in');
				await c.cmd(Buffer.from(m.password ?? '').toString('base64'), [235], 'Sign-in');
			}
		}
		await c.cmd(`MAIL FROM:<${address(m.from)}>`, [250], 'Sender');
		for (const to of m.to) await c.cmd(`RCPT TO:<${address(to)}>`, [250, 251], `Recipient ${to}`);
		await c.cmd('DATA', [354]);
		// Dot-stuffing: a line starting with "." gets another.
		const body = buildMessage(m).replace(/\r?\n/g, '\r\n').replace(/^\./gm, '..');
		c.sock.write(`${body}\r\n.\r\n`);
		r = await c.read();
		if (r.code !== 250) throw new Error(`Sending: ${r.code} ${r.text}`);
		await c.cmd('QUIT', [221]).catch(() => {});
	} finally {
		c.sock.destroy();
	}
}
