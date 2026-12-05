/** Sends a composed message through one channel. Every sender throws with the service's own reason. */
import type { Channel, ChannelSecrets } from '#lib/types.ts';
import { fetchError } from '../sources/pangolin.ts';
import type { Message } from './message.ts';
import { sendMail } from './smtp.ts';

async function post(url: string, init: { method?: string; headers?: Record<string, string>; body: string | URLSearchParams }, service: string): Promise<Response> {
	let res: Response;
	try {
		res = await fetch(url, { method: init.method ?? 'POST', headers: init.headers, body: init.body, signal: AbortSignal.timeout(15_000) });
	} catch (err) {
		throw fetchError(err, service);
	}
	if (!res.ok) {
		const text = (await res.text().catch(() => '')).slice(0, 300);
		let reason = text;
		try {
			const j = JSON.parse(text);
			reason = j.message ?? j.description ?? j.error?.message ?? j.error ?? j.errors?.[0] ?? text;
		} catch {}
		throw new Error(`${service} answered ${res.status}${reason ? `: ${typeof reason === 'string' ? reason : JSON.stringify(reason)}` : ''}`);
	}
	return res;
}

const json = (o: unknown) => ({ headers: { 'content-type': 'application/json' }, body: JSON.stringify(o) });

/** Slack's mrkdwn: *bold*, <url|text>. */
const slackMarkdown = (md: string) => md.replace(/\*\*\[([^\]]+)\]\(([^)]+)\)\*\*/g, '*<$2|$1>*').replace(/\*\*([^*]+)\*\*/g, '*$1*');

/** Telegram's HTML subset. */
const telegramHtml = (m: Message) =>
	`<b>${esc(m.title)}</b>\n${esc(m.text)}`;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function fill(template: string, m: Message): string {
	const a = m.alerts[0];
	const vals: Record<string, string> = {
		title: m.title,
		text: m.text,
		markdown: m.markdown,
		level: m.level,
		name: a?.monitor.name ?? '',
		status: a?.kind ?? '',
		message: a?.message ?? '',
		url: a?.monitor.config.url ?? a?.monitor.facts.address ?? '',
		monitorId: a?.monitor.id ?? ''
	};
	// Values go into JSON strings: escape them as such.
	return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => JSON.stringify(vals[k] ?? '').slice(1, -1));
}

export async function sendTo(ch: Pick<Channel, 'kind' | 'config' | 'name'>, s: ChannelSecrets, m: Message): Promise<void> {
	const c = ch.config;
	switch (ch.kind) {
		case 'slack': {
			const url = c.url;
			if (!url) throw new Error('No webhook URL');
			await post(url, json({ text: m.title, blocks: [{ type: 'section', text: { type: 'mrkdwn', text: slackMarkdown(m.markdown) } }] }), 'Slack');
			return;
		}
		case 'discord': {
			const url = c.url;
			if (!url) throw new Error('No webhook URL');
			const color = m.level === 'down' ? 0xdc2626 : m.level === 'up' ? 0x16a34a : 0xd97706;
			await post(url, json({ username: 'Vigil', embeds: [{ title: m.title.slice(0, 256), description: m.markdown.slice(0, 4000), color }] }), 'Discord');
			return;
		}
		case 'teams': {
			const url = c.url;
			if (!url) throw new Error('No webhook URL');
			const card = {
				type: 'AdaptiveCard',
				$schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
				version: '1.4',
				body: [
					{ type: 'TextBlock', text: m.title, weight: 'Bolder', size: 'Medium', wrap: true },
					{ type: 'TextBlock', text: m.markdown, wrap: true }
				]
			};
			await post(url, json({ type: 'message', attachments: [{ contentType: 'application/vnd.microsoft.card.adaptive', content: card }] }), 'Teams');
			return;
		}
		case 'email': {
			if (!c.host || !c.from || !c.to?.length) throw new Error('Set the server, sender and recipients');
			await sendMail({
				host: c.host,
				port: c.port ?? (c.security === 'tls' ? 465 : c.security === 'none' ? 25 : 587),
				security: c.security ?? 'starttls',
				username: c.username,
				password: s.password,
				from: c.from,
				to: c.to,
				subject: m.title.replace(/^\S+\s/, ''),
				text: m.text,
				html: m.html
			});
			return;
		}
		case 'twilio': {
			if (!c.accountSid || !s.token || !c.from || !c.to?.length) throw new Error('Set the account SID, auth token, from number and recipients');
			// SMS: the title and the first lines, kept short.
			const body = `${m.title}\n${m.text}`.slice(0, 600);
			const auth = `Basic ${Buffer.from(`${c.accountSid}:${s.token}`).toString('base64')}`;
			const url = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(c.accountSid)}/Messages.json`;
			const errors: string[] = [];
			for (const to of c.to) {
				const form = new URLSearchParams({ To: to, Body: body });
				if (c.from.startsWith('MG')) form.set('MessagingServiceSid', c.from);
				else form.set('From', c.from);
				await post(url, { headers: { authorization: auth, 'content-type': 'application/x-www-form-urlencoded' }, body: form }, 'Twilio').catch((e: Error) => errors.push(`${to}: ${e.message}`));
			}
			if (errors.length) throw new Error(errors.join('; '));
			return;
		}
		case 'ntfy': {
			const base = (c.url || 'https://ntfy.sh').replace(/\/+$/, '');
			if (!c.topic) throw new Error('No topic');
			const headers: Record<string, string> = {
				// Header values must be Latin-1: ntfy decodes RFC 2047 for the rest.
				title: `=?UTF-8?B?${Buffer.from(m.title.replace(/^\S+\s/, '')).toString('base64')}?=`,
				priority: String(c.priority ?? (m.level === 'down' ? 4 : 3)),
				tags: m.level === 'down' ? 'red_circle' : m.level === 'up' ? 'green_circle' : 'bell',
				markdown: 'yes'
			};
			if (s.token) headers.authorization = s.token.includes(':') ? `Basic ${Buffer.from(s.token).toString('base64')}` : `Bearer ${s.token}`;
			const link = m.markdown.match(/\]\((https?:[^)]+)\)/)?.[1];
			if (link) headers.click = link;
			await post(`${base}/${encodeURIComponent(c.topic)}`, { headers, body: m.markdown }, 'ntfy');
			return;
		}
		case 'gotify': {
			if (!c.url || !s.token) throw new Error('Set the server and app token');
			await post(
				`${c.url.replace(/\/+$/, '')}/message`,
				{ ...json({ title: m.title, message: m.markdown, priority: c.priority ?? (m.level === 'down' ? 8 : 5), extras: { 'client::display': { contentType: 'text/markdown' } } }), headers: { 'content-type': 'application/json', 'x-gotify-key': s.token } },
				'Gotify'
			);
			return;
		}
		case 'telegram': {
			if (!s.token || !c.chatId) throw new Error('Set the bot token and chat ID');
			await post(`https://api.telegram.org/bot${s.token}/sendMessage`, json({ chat_id: c.chatId, text: telegramHtml(m).slice(0, 4000), parse_mode: 'HTML', disable_web_page_preview: true }), 'Telegram');
			return;
		}
		case 'pushover': {
			if (!s.token || !s.userKey) throw new Error('Set the app token and user key');
			await post(
				'https://api.pushover.net/1/messages.json',
				json({ token: s.token, user: s.userKey, title: m.title.slice(0, 250), message: m.text.slice(0, 1000) || m.title, priority: c.priority ?? (m.level === 'down' ? 1 : 0) }),
				'Pushover'
			);
			return;
		}
		case 'matrix': {
			if (!c.url || !c.room || !s.token) throw new Error('Set the homeserver, room and access token');
			const txn = `vigil-${Date.now()}-${Math.random().toString(36).slice(2)}`;
			await post(
				`${c.url.replace(/\/+$/, '')}/_matrix/client/v3/rooms/${encodeURIComponent(c.room)}/send/m.room.message/${txn}`,
				{
					method: 'PUT',
					headers: { 'content-type': 'application/json', authorization: `Bearer ${s.token}` },
					body: JSON.stringify({ msgtype: 'm.text', body: `${m.title}\n${m.text}`, format: 'org.matrix.custom.html', formatted_body: `<b>${esc(m.title)}</b><br>${esc(m.text).replace(/\n/g, '<br>')}` })
				},
				'Matrix'
			);
			return;
		}
		case 'apprise': {
			if (!c.url) throw new Error("Set the Apprise API's address");
			const base = c.url.replace(/\/+$/, '');
			const type = m.level === 'down' ? 'failure' : m.level === 'up' ? 'success' : 'info';
			// Notification URLs here (stateless), or a saved configuration's key/tag on the Apprise server.
			if (s.webhook) await post(`${base}/notify/`, json({ urls: s.webhook, title: m.title, body: m.text, type }), 'Apprise');
			else if (c.appriseTag) await post(`${base}/notify/${encodeURIComponent(c.appriseTag)}`, json({ title: m.title, body: m.text, type }), 'Apprise');
			else throw new Error('Give Apprise notification URLs or a configuration key');
			return;
		}
		case 'webhook': {
			if (!c.url) throw new Error('No URL');
			const body = c.template?.trim()
				? fill(c.template, m)
				: JSON.stringify({
						title: m.title,
						level: m.level,
						text: m.text,
						alerts: m.alerts.map((a) => ({ kind: a.kind, monitor: { id: a.monitor.id, name: a.monitor.name, kind: a.monitor.kind }, message: a.message, durationS: a.durationS ?? null, affected: a.affected }))
					});
			const headers: Record<string, string> = { 'content-type': 'application/json', ...(c.headers ?? {}) };
			if (s.token) headers.authorization = /^(Bearer|Basic) /i.test(s.token) ? s.token : `Bearer ${s.token}`;
			await post(c.url, { method: c.method ?? 'POST', headers, body }, new URL(c.url).host);
			return;
		}
	}
}
