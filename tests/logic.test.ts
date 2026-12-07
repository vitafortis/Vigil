import './env.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { causeOf, nextState, projectState, type Prev } from '../src/lib/server/state.ts';
import { activeRange, covers, nextStart } from '../src/lib/maintenance.ts';
import { channelsFor, reminderFor, ruleMatches } from '../src/lib/routing.ts';
import { jsonAt, statusAccepted } from '../src/lib/server/checks/http.ts';
import { pingTime } from '../src/lib/server/checks/net.ts';
import { containerHealth } from '../src/lib/server/sources/arcane.ts';
import { matchContainers, resourceState } from '../src/lib/server/sources/sync.ts';
import { buildMessage } from '../src/lib/server/notify/smtp.ts';
import { compose } from '../src/lib/server/notify/message.ts';
import { globMatch } from '../src/lib/glob.ts';
import { checkUrl } from '../src/lib/monitors.ts';
import type { Channel, Monitor, Rule } from '../src/lib/types.ts';

const prev = (p: Partial<Prev> = {}): Prev => ({ status: 'up', settled: 'up', failures: 0, retries: 3, statusSince: null, causeId: null, ...p });

test('a monitor is down only after `retries` failures in a row', () => {
	let p = prev();
	const fail = { ok: false, message: 'HTTP 502' };
	let n = nextState(p, fail, null, false);
	assert.equal(n.status, 'pending');
	assert.equal(n.changed, false);
	assert.equal(n.beat, 2);
	p = { ...p, status: n.status, failures: n.failures };
	n = nextState(p, fail, null, false);
	assert.equal(n.status, 'pending');
	p = { ...p, status: n.status, failures: n.failures };
	n = nextState(p, fail, null, false);
	assert.equal(n.status, 'down');
	assert.equal(n.changed, true);
	assert.equal(n.from, 'up');
	assert.equal(n.notify, 'down');
});

test('a blip that recovers while failing changes nothing', () => {
	const n = nextState(prev({ status: 'pending', failures: 2 }), { ok: true, message: 'ok' }, null, false);
	assert.equal(n.status, 'up');
	assert.equal(n.changed, false);
	assert.equal(n.notify, null);
});

test('recovery from down notifies up', () => {
	const n = nextState(prev({ status: 'down', settled: 'down', failures: 5 }), { ok: true, message: 'ok' }, null, false);
	assert.equal(n.status, 'up');
	assert.equal(n.notify, 'up');
	assert.equal(n.failures, 0);
});

test('a failing dependency makes it down at once, with the cause', () => {
	const n = nextState(prev(), { ok: false, message: 'refused' }, 'host', false);
	assert.equal(n.status, 'down');
	assert.equal(n.causeId, 'host');
});

test("can't-tell is unknown, and counts as down for uptime only with a cause", () => {
	assert.equal(nextState(prev(), { ok: null, message: '?' }, null, false).beat, null);
	const n = nextState(prev(), { ok: null, message: '?' }, 'arcane', false);
	assert.equal(n.status, 'unknown');
	assert.equal(n.beat, 0);
	assert.equal(n.notify, null);
});

test('maintenance overrides everything and never notifies', () => {
	const n = nextState(prev(), { ok: false, message: 'x' }, null, true);
	assert.equal(n.status, 'maintenance');
	assert.equal(n.notify, null);
	assert.equal(n.beat, 3);
});

test('causeOf finds the root of a failing chain', () => {
	const ms = new Map(
		[
			{ id: 'api', dependsOn: [], status: 'down', causeId: null, enabled: true },
			{ id: 'env', dependsOn: ['api'], status: 'unknown', causeId: 'api', enabled: true },
			{ id: 'ctr', dependsOn: ['env'], status: 'unknown', causeId: 'api', enabled: true },
			{ id: 'res', dependsOn: ['ctr', 'site'], status: 'up', causeId: null, enabled: true },
			{ id: 'site', dependsOn: [], status: 'up', causeId: null, enabled: true }
		].map((m) => [m.id, m as Pick<Monitor, 'id' | 'dependsOn' | 'status' | 'causeId' | 'enabled'>])
	);
	assert.equal(causeOf({ id: 'res', dependsOn: ['ctr', 'site'] }, ms), 'api');
	assert.equal(causeOf({ id: 'x', dependsOn: ['site'] }, ms), null);
});

test('maintenance windows: once, daily across midnight, weekly', () => {
	const at = new Date(2026, 11, 5, 23, 30).getTime(); // Saturday
	const once = { repeat: 'once' as const, start: new Date(2026, 11, 5, 23).toISOString(), end: new Date(2026, 11, 6, 1).toISOString(), time: null, durationMin: null, days: [], enabled: true };
	assert.ok(activeRange(once, at));
	assert.equal(activeRange({ ...once, enabled: false }, at), null);
	const daily = { repeat: 'daily' as const, start: null, end: null, time: '23:00', durationMin: 120, days: [], enabled: true };
	assert.ok(activeRange(daily, at));
	assert.ok(activeRange(daily, new Date(2026, 11, 6, 0, 30).getTime()), 'still on after midnight');
	assert.equal(activeRange(daily, new Date(2026, 11, 6, 1, 30).getTime()), null);
	const weekly = { ...daily, repeat: 'weekly' as const, days: [0] };
	assert.equal(activeRange(weekly, at), null);
	assert.equal(new Date(nextStart(weekly, at)!).getDay(), 0);
	assert.ok(covers({ scope: { all: false, monitorIds: [], tags: ['media'], sourceIds: [] } }, { id: 'a', tags: ['media'], sourceId: null }));
});

const ch = (id: string, isDefault: boolean): Channel => ({ id, name: id, kind: 'slack', config: {}, secrets: [], enabled: true, isDefault, sendRecovery: true, lastSentAt: null, lastError: null, createdAt: '' });
const rule = (r: Partial<Rule>): Rule => ({ id: 'r', name: 'r', match: { sourceIds: [], kinds: [], tags: [], names: [] }, channelIds: [], exclusive: false, enabled: true, position: 0, reminderMin: null, ...r });

test('routing: defaults, extra rules, only-rules and a monitor of its own', () => {
	const channels = [ch('slack', true), ch('sms', false), ch('email', false)];
	const m = { name: 'jellyfin', kind: 'arcane-container' as const, sourceId: 's1', tags: ['media'], config: {} };
	assert.deepEqual(channelsFor(m, [], channels).map((c) => c.id), ['slack']);
	const sms = rule({ match: { sourceIds: [], kinds: [], tags: ['critical'], names: [] }, channelIds: ['sms'] });
	assert.deepEqual(channelsFor({ ...m, tags: ['critical'] }, [sms], channels).map((c) => c.id), ['slack', 'sms']);
	const only = rule({ match: { sourceIds: [], kinds: [], tags: [], names: ['jelly*'] }, channelIds: ['email'], exclusive: true });
	assert.deepEqual(channelsFor(m, [sms, only], channels).map((c) => c.id), ['email']);
	assert.deepEqual(channelsFor({ ...m, config: { channels: ['sms'] } }, [only], channels).map((c) => c.id), ['sms']);
	assert.equal(ruleMatches(rule({ match: { sourceIds: ['other'], kinds: [], tags: [], names: [] } }), m), false);
});

test('reminders: own setting, then the most frequent rule, then the default', () => {
	const m = { name: 'db', kind: 'arcane-container' as const, sourceId: 's1', tags: ['critical'], reminderMin: null };
	const tagged = (tag: string, reminderMin: number | null) => rule({ match: { sourceIds: [], kinds: [], tags: [tag], names: [] }, reminderMin });
	assert.equal(reminderFor(m, [], 60), 60);
	assert.equal(reminderFor(m, [tagged('critical', 5), tagged('critical', 15)], 60), 5);
	assert.equal(reminderFor(m, [tagged('important', 15)], 60), 60);
	assert.equal(reminderFor(m, [tagged('critical', null)], 60), 60);
	assert.equal(reminderFor(m, [tagged('critical', 0), tagged('critical', 30)], 60), 30);
	assert.equal(reminderFor(m, [tagged('critical', 0)], 60), 0);
	assert.equal(reminderFor(m, [{ ...tagged('critical', 5), enabled: false }], 60), 60);
	assert.equal(reminderFor({ ...m, reminderMin: 120 }, [tagged('critical', 5)], 60), 120);
});

test('status code specs', () => {
	assert.ok(statusAccepted(200, ''));
	assert.ok(statusAccepted(302, undefined));
	assert.ok(!statusAccepted(404, ''));
	assert.ok(statusAccepted(401, '200-399,401,403'));
	assert.ok(statusAccepted(204, '2xx'));
	assert.ok(!statusAccepted(502, '200-399,401,403'));
});

test('json paths', () => {
	assert.equal(jsonAt({ data: { items: [{ status: 'ok' }] } }, 'data.items[0].status'), 'ok');
	assert.equal(jsonAt({ a: 1 }, 'a.b'), undefined);
});

test('ping output', () => {
	assert.equal(pingTime('64 bytes from 1.1.1.1: seq=0 ttl=57 time=12.345 ms'), 12);
	assert.equal(pingTime('no reply'), null);
});

test('container states', () => {
	assert.equal(containerHealth({ state: 'running', status: 'Up 3 hours (healthy)' }, { healthMatters: true }).ok, true);
	assert.equal(containerHealth({ state: 'running', status: 'Up 3 hours (unhealthy)' }, { healthMatters: true }).ok, false);
	assert.equal(containerHealth({ state: 'running', status: 'Up 3 hours (unhealthy)' }, { healthMatters: false }).ok, true);
	assert.equal(containerHealth({ state: 'exited', status: 'Exited (1) 2 minutes ago' }, { healthMatters: true }).ok, false);
	assert.equal(containerHealth({ state: 'restarting', status: 'Restarting (1) 5 seconds ago' }, { healthMatters: true }).ok, false);
});

test('Pangolin targets match containers by name, then by a single published port', () => {
	const cs = [
		{ id: 'jf', addresses: new Set(['jellyfin', '172.18.0.5', ':8096']) },
		{ id: 'pg', addresses: new Set(['postgres', ':5432']) },
		{ id: 'web1', addresses: new Set(['web1', ':80']) },
		{ id: 'web2', addresses: new Set(['web2', ':80']) }
	];
	assert.deepEqual(matchContainers(cs, 'jellyfin', 8096), ['jf']);
	assert.deepEqual(matchContainers(cs, '172.18.0.5', 1), ['jf']);
	assert.deepEqual(matchContainers(cs, '192.168.1.20', 5432), ['pg']);
	assert.deepEqual(matchContainers(cs, '192.168.1.20', 80), [], 'ambiguous port');
	assert.deepEqual(matchContainers(cs, 'nas.lan', 5432), [], 'a name that is no container');
});

test('Pangolin resource state', () => {
	const sites = new Map([[1, { siteId: 1, niceId: 'hp', name: 'hp', type: 'newt', online: false }]]);
	const r = { resourceId: 1, niceId: 'x', name: 'x', ssl: true, fullDomain: 'x.example.com', proxyPort: null, enabled: true };
	assert.match(resourceState(r, [{ targetId: 1, ip: 'a', port: 1, enabled: true, siteId: 1 }], sites).message, /offline/);
	const online = new Map([[1, { ...sites.get(1)!, online: true }]]);
	const unhealthy = resourceState(r, [{ targetId: 1, ip: 'a', port: 1, enabled: true, siteId: 1, hcEnabled: true, healthStatus: 'unhealthy' }], online);
	assert.equal(unhealthy.ok, false);
	assert.equal(resourceState({ ...r, health: 'healthy' }, [{ targetId: 1, ip: 'a', port: 1, enabled: true, siteId: 1, hcEnabled: true, healthStatus: 'healthy' }], online).ok, true);
});

test('globs', () => {
	assert.ok(globMatch('*-backup', 'db-backup'));
	assert.ok(globMatch('Jelly*', 'jellyfin'));
	assert.ok(!globMatch('jelly', 'jellyfin'));
});

test('email: multipart, encoded subject', () => {
	const msg = buildMessage({ from: 'Vigil <v@example.com>', to: ['a@example.com'], subject: '🔴 down', text: 'hi', html: '<b>hi</b>' });
	assert.match(msg, /Subject: =\?UTF-8\?B\?/);
	assert.match(msg, /multipart\/alternative/);
	assert.match(msg, /Message-ID: <[^@]+@example\.com>/);
});

test('one message names the root and lists what it took down', () => {
	const m = { id: 'a', name: 'Arcane', kind: 'connection' as const, config: {}, facts: {} };
	const msg = compose([{ kind: 'down', monitor: m, message: "Couldn't reach arcane.lan", affected: ['jellyfin', 'sonarr', 'Jellyfin (resource)'] }], 'https://vigil.example.com');
	assert.equal(msg.title, '🔴 Arcane is down');
	assert.match(msg.text, /Also affected \(3\): jellyfin, sonarr/);
	assert.match(msg.text, /https:\/\/vigil\.example\.com\/m\/a/);
	const two = compose(
		[
			{ kind: 'down', monitor: m, message: 'x', affected: [] },
			{ kind: 'up', monitor: { ...m, id: 'b', name: 'Plex' }, message: 'ok', durationS: 600, affected: [] }
		],
		null
	);
	assert.equal(two.title, '🔴 Vigil: 1 down, 1 back up');
	assert.match(two.text, /Plex is back up after 10m/);
});

test('checkUrl: a Pangolin resource with a health path', () => {
	assert.equal(checkUrl({ url: 'https://app.example.com' }), 'https://app.example.com');
	assert.equal(checkUrl({ url: 'https://app.example.com', checkPath: '/health' }), 'https://app.example.com/health');
	assert.equal(checkUrl({ url: 'https://app.example.com/', checkPath: '/api/status?full=1' }), 'https://app.example.com/api/status?full=1');
	assert.equal(checkUrl({ checkPath: '/health' }), undefined);
});

test('a project is up while none of its containers is down, partial while some are, down when all are', () => {
	const c = (name: string, status: Monitor['status']) => ({ name, status });
	assert.deepEqual(projectState([c('a', 'up'), c('b', 'pending')]), { ok: true, message: '2 of 2 up' });
	assert.deepEqual(projectState([c('a', 'up'), c('c', 'down'), c('b', 'down')]), { ok: true, partial: true, message: '1 of 3 up · down: b, c' });
	assert.deepEqual(projectState([c('a', 'down'), c('b', 'down'), c('p', 'paused')]), { ok: false, message: 'All 2 down: a, b' });
	assert.equal(projectState([c('a', 'unknown')]).ok, null);
	assert.equal(projectState([]).ok, null);
});

test('partial: settles after the retries, notifies, and recovers', () => {
	const part = { ok: true, partial: true, message: '1 of 2 up' };
	let n = nextState(prev({ retries: 2 }), part, null, false);
	assert.equal(n.status, 'pending');
	n = nextState(prev({ retries: 2, status: 'pending', failures: 1 }), part, null, false);
	assert.equal(n.status, 'partial');
	assert.equal(n.notify, 'partial');
	assert.equal(n.beat, 4);
	// Partial to down is news; down to partial too.
	assert.equal(nextState(prev({ status: 'partial', settled: 'partial', failures: 3 }), { ok: false, message: 'All 2 down' }, null, false).notify, 'down');
	assert.equal(nextState(prev({ status: 'down', settled: 'down', failures: 3 }), part, null, false).notify, 'partial');
	assert.equal(nextState(prev({ status: 'partial', settled: 'partial', failures: 3 }), { ok: true, message: '2 of 2 up' }, null, false).notify, 'up');
});

test('a partial alert reads as partly down', () => {
	const m = { id: 'p', name: 'immich', kind: 'arcane-project' as const, config: {}, facts: {} };
	const msg = compose([{ kind: 'partial', monitor: m, message: '2 of 3 up · down: immich-ml', affected: [] }], null);
	assert.equal(msg.title, '🟠 immich is partly down');
	assert.equal(msg.level, 'down');
});
