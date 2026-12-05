/** What a notification says, in plain text (SMS), Markdown (chat) and HTML (email). */
import type { Monitor } from '#lib/types.ts';
import { KIND_LABEL } from '#lib/monitors.ts';

export type AlertKind = 'down' | 'partial' | 'up' | 'reminder' | 'cert' | 'test';

export type Alert = {
	kind: AlertKind;
	monitor: Pick<Monitor, 'id' | 'name' | 'kind' | 'config' | 'facts'>;
	message: string;
	/** up: how long it was down; reminder: how long it's been down. */
	durationS?: number | null;
	/** Monitors down because this one is (for a project, also its down containers). */
	affected: string[];
};

export type Message = { title: string; text: string; markdown: string; html: string; level: 'down' | 'up' | 'info'; alerts: Alert[] };

export function duration(s: number | null | undefined): string {
	if (s == null) return '';
	if (s < 90) return `${Math.max(1, Math.round(s))}s`;
	if (s < 5400) return `${Math.round(s / 60)}m`;
	if (s < 172800) return `${Math.floor(s / 3600)}h ${Math.round((s % 3600) / 60)}m`.replace(/ 0m$/, '');
	return `${Math.round(s / 86400)}d`;
}

const ICON: Record<AlertKind, string> = { down: '🔴', partial: '🟠', up: '🟢', reminder: '⏰', cert: '🔒', test: '🔔' };

function headline(a: Alert): string {
	switch (a.kind) {
		case 'down':
			return `${a.monitor.name} is down`;
		case 'partial':
			return `${a.monitor.name} is partly down`;
		case 'up':
			return `${a.monitor.name} is back up${a.durationS ? ` after ${duration(a.durationS)}` : ''}`;
		case 'reminder':
			return `${a.monitor.name} is still down${a.durationS ? ` (${duration(a.durationS)})` : ''}`;
		case 'cert':
			return `${a.monitor.name}: ${a.message}`;
		case 'test':
			return 'Test notification from Vigil';
	}
}

function where(a: Alert): string {
	return a.monitor.config.url ?? a.monitor.facts.address ?? (a.monitor.config.host ? `${a.monitor.config.host}${a.monitor.config.port ? `:${a.monitor.config.port}` : ''}` : '');
}

function affectedLine(a: Alert, max = 8): string {
	if (!a.affected.length) return '';
	const shown = a.affected.slice(0, max).join(', ');
	return `Also affected (${a.affected.length}): ${shown}${a.affected.length > max ? `, +${a.affected.length - max} more` : ''}`;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function compose(alerts: Alert[], baseUrl: string | null): Message {
	const downs = alerts.filter((a) => a.kind === 'down' || a.kind === 'reminder');
	const partials = alerts.filter((a) => a.kind === 'partial');
	const ups = alerts.filter((a) => a.kind === 'up');
	const level: Message['level'] = downs.length || partials.length ? 'down' : ups.length ? 'up' : 'info';
	let title: string;
	if (alerts.length === 1) title = `${ICON[alerts[0].kind]} ${headline(alerts[0])}`;
	else {
		const parts = [];
		if (downs.length) parts.push(`${downs.length} down`);
		if (partials.length) parts.push(`${partials.length} partly down`);
		if (ups.length) parts.push(`${ups.length} back up`);
		const other = alerts.length - downs.length - partials.length - ups.length;
		if (other) parts.push(`${other} other`);
		title = `${downs.length ? ICON.down : partials.length ? ICON.partial : ups.length ? ICON.up : ICON.test} Vigil: ${parts.join(', ')}`;
	}
	const link = (a: Alert) => (baseUrl && a.kind !== 'test' ? `${baseUrl.replace(/\/+$/, '')}/m/${a.monitor.id}` : null);

	const text: string[] = [];
	const md: string[] = [];
	const html: string[] = [];
	for (const a of alerts) {
		const kind = a.kind === 'test' ? '' : KIND_LABEL[a.monitor.kind];
		const detail = [a.kind === 'cert' || a.kind === 'test' ? '' : a.message, where(a)].filter(Boolean).join(' · ');
		const aff = affectedLine(a);
		if (alerts.length > 1) text.push(`${ICON[a.kind]} ${headline(a)}`);
		if (detail) text.push(alerts.length > 1 ? `  ${detail}` : detail);
		if (aff) text.push(alerts.length > 1 ? `  ${aff}` : aff);
		const l = link(a);
		md.push(`${ICON[a.kind]} **${l ? `[${headline(a)}](${l})` : headline(a)}**${kind ? ` _(${kind})_` : ''}${detail ? `\n${detail}` : ''}${aff ? `\n${aff}` : ''}`);
		html.push(
			`<tr><td style="padding:10px 0;border-bottom:1px solid #eee"><div style="font-weight:600">${ICON[a.kind]} ${l ? `<a href="${esc(l)}" style="color:inherit">${esc(headline(a))}</a>` : esc(headline(a))}</div>` +
				`${kind ? `<div style="color:#888;font-size:12px">${esc(kind)}</div>` : ''}${detail ? `<div style="margin-top:4px">${esc(detail)}</div>` : ''}${aff ? `<div style="margin-top:4px;color:#888">${esc(aff)}</div>` : ''}</td></tr>`
		);
	}
	if (alerts.length === 1 && link(alerts[0])) text.push(link(alerts[0])!);
	if (alerts[0]?.kind === 'test') {
		text.push('If you can read this, this channel works.');
		md.push('If you can read this, this channel works.');
	}
	const color = level === 'down' ? '#dc2626' : level === 'up' ? '#16a34a' : '#d97706';
	return {
		title,
		level,
		alerts,
		text: text.join('\n'),
		markdown: md.join('\n\n'),
		html: `<div style="font-family:system-ui,-apple-system,sans-serif;font-size:14px;color:#111;max-width:560px"><div style="border-left:4px solid ${color};padding-left:12px;font-size:16px;font-weight:600">${esc(title)}</div><table style="width:100%;border-collapse:collapse;margin-top:8px">${html.join('')}</table><p style="color:#999;font-size:12px">Sent by Vigil${baseUrl ? ` · <a href="${esc(baseUrl)}" style="color:#999">${esc(baseUrl)}</a>` : ''}</p></div>`
	};
}
