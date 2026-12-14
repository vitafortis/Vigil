/**
 * Grouping rules against a fake Arcane: containers that come and go under changing names (one per
 * Orbital session) fold into one group monitor; a new one is watched when its group is; with
 * forgetGone, a removed one is deleted instead of kept as gone; an empty group stays.
 */
import './env.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { groupOf, isLeftover, syncSource } from '../src/lib/server/sources/sync.ts';
import { setWatching } from '../src/lib/server/watch.ts';
import { createSource, getMonitor, listMonitors } from '../src/lib/server/store.ts';

async function listen(server: Server): Promise<{ url: string; server: Server }> {
	await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
	return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server };
}

const ctr = (name: string, image: string, labels: Record<string, string> = {}) => ({ id: name, names: [`/${name}`], image, state: 'running', status: 'Up 1 hour', created: 0, labels, ports: [] });
const SESSION = 'ghcr.io/vitafortis/orbital-session:latest';

test('groupOf: label, then the first rule that matches, then the compose project', () => {
	const rules = [
		{ name: 'Sessions', match: ['image:ghcr.io/vitafortis/orbital-session'], forgetGone: true },
		{ name: 'Workers', match: ['worker-*', 'label:role=worker'], forgetGone: false }
	];
	assert.equal(groupOf(rules, ctr('orbital-saga', SESSION))?.name, 'Sessions', 'image without its tag');
	assert.equal(groupOf(rules, ctr('orbital-ai', 'ghcr.io/vitafortis/orbital:latest')), null);
	assert.equal(groupOf(rules, ctr('worker-7', 'busybox'))?.name, 'Workers');
	assert.equal(groupOf(rules, ctr('x', 'busybox', { role: 'worker' }))?.name, 'Workers');
	assert.equal(groupOf(rules, ctr('x', 'busybox', { 'com.docker.compose.project': 'immich' }))?.name, 'immich');
	assert.equal(groupOf(rules, ctr('x', 'busybox', { 'com.docker.compose.project': 'immich' }))?.rule, null);
	assert.equal(groupOf(rules, ctr('worker-1', 'busybox', { 'vigil.group': 'Batch' }))?.name, 'Batch', 'the label wins');
});

test('leftovers from a failed recreate are skipped, not down', () => {
	const live = ctr('octo-modern', 'octo');
	const left = { ...ctr('8cfb7968bbcc_octo-modern', 'octo'), state: 'created', status: 'Created' };
	const names = new Set(['octo-modern', '8cfb7968bbcc_octo-modern']);
	assert.ok(isLeftover(left, names));
	assert.ok(!isLeftover(live, names));
	assert.ok(!isLeftover({ ...left, state: 'running' }, names), 'a running one is real');
	assert.ok(!isLeftover(left, new Set(['8cfb7968bbcc_octo-modern'])), 'only beside the container it replaced');
});

test('grouping rules: one row for changing sessions, watched and forgotten with their group', async (t) => {
	let sessions = ['orbital-coffer', 'orbital-saga'];
	const arcane = await listen(
		createServer((req, res) => {
			const path = req.url ?? '';
			let body: unknown = { message: 'no' };
			if (path.startsWith('/api/agents?')) body = { success: true, data: [{ id: '0', name: 'hp', status: 'online', enabled: true }] };
			else if (path.startsWith('/api/agents/0/containers')) body = { success: true, data: [ctr('orbital-ai', 'ghcr.io/vitafortis/orbital:latest'), ...sessions.map((n) => ctr(n, SESSION))] };
			res.writeHead(200, { 'content-type': 'application/json' });
			res.end(JSON.stringify(body));
		})
	);
	t.after(() => arcane.server.close());

	const a = createSource({
		name: 'Arcane',
		kind: 'arcane',
		config: { url: arcane.url, syncSeconds: 60, autoMonitor: false, exclude: [], tags: [], intervalS: 60, retries: 2, groups: [{ name: 'Orbital sessions', match: ['image:ghcr.io/vitafortis/orbital-session*'], forgetGone: true }] },
		apiKey: 'arc_test'
	});
	const byName = () => new Map(listMonitors().map((m) => [m.name, m]));

	await syncSource(a.id);
	let ms = byName();
	const group = ms.get('Orbital sessions');
	assert.equal(group?.kind, 'arcane-project');
	assert.equal(ms.get('orbital-saga')?.facts.project, 'Orbital sessions');
	assert.equal(ms.get('orbital-ai')?.facts.project, undefined, 'the app itself is not a session');
	assert.equal(ms.get('orbital-saga')?.enabled, false, 'nothing is watched until someone says so');

	// Watch the group and its sessions; a session started later is watched without asking.
	setWatching(getMonitor(group!.id)!, true, false);
	for (const n of sessions) setWatching(getMonitor(ms.get(n)!.id)!, true, false);
	sessions = [...sessions, 'orbital-vigil'];
	await syncSource(a.id);
	ms = byName();
	assert.equal(ms.get('orbital-vigil')?.enabled, true);
	assert.equal(ms.get('orbital-vigil')?.facts.project, 'Orbital sessions');

	// A finished session is forgotten, not kept under "no longer listed".
	sessions = ['orbital-vigil'];
	await syncSource(a.id);
	ms = byName();
	assert.ok(!ms.has('orbital-coffer') && !ms.has('orbital-saga'));
	assert.equal(listMonitors().filter((m) => m.goneAt).length, 0);

	// With no sessions at all, the group stays.
	sessions = [];
	await syncSource(a.id);
	ms = byName();
	assert.equal(ms.get('Orbital sessions')?.goneAt, null);
	assert.ok(!ms.has('orbital-vigil'));
	assert.ok(ms.has('orbital-ai'));
});
