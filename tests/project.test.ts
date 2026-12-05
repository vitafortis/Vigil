/**
 * Compose projects against a fake Arcane: a project of two or more containers gets a monitor
 * that is up, partial or down; a container going down sends one alert, about its project; a
 * `project:` pattern skips a project; ignoring a project ignores its containers, new ones too.
 */
import './env.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { syncSource } from '../src/lib/server/sources/sync.ts';
import { runCheck } from '../src/lib/server/checks/index.ts';
import { record } from '../src/lib/server/engine.ts';
import { flush } from '../src/lib/server/notify/index.ts';
import { setWatching } from '../src/lib/server/watch.ts';
import { createChannel, createSource, getMonitor, getSettings, listMonitors, saveSettings } from '../src/lib/server/store.ts';

async function listen(server: Server): Promise<{ url: string; server: Server }> {
	await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
	return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server };
}

const ctr = (name: string, project: string, state = 'running') => ({ id: name, names: [`/${name}`], image: `img/${name}`, state, status: state === 'running' ? 'Up 1 hour' : 'Exited (1)', created: 0, labels: { 'com.docker.compose.project': project }, ports: [] });

test('compose projects: partial, one alert, skip and ignore', async (t) => {
	const states: Record<string, string> = { 'immich-server': 'running', 'immich-ml': 'running', 'immich-db': 'running' };
	let extra = false;
	const arcane = await listen(
		createServer((req, res) => {
			const path = req.url ?? '';
			let body: unknown = { message: 'no' };
			if (path.startsWith('/api/agents?')) body = { success: true, data: [{ id: '0', name: 'hp', status: 'online', enabled: true }] };
			else if (path.startsWith('/api/agents/0/containers')) {
				body = {
					success: true,
					data: [
						...Object.entries(states).map(([n, s]) => ctr(n, 'immich', s)),
						ctr('test-a', 'test-stack'),
						ctr('test-b', 'test-stack'),
						ctr('sonarr', 'sonarr'),
						...(extra ? [ctr('immich-redis', 'immich')] : [])
					]
				};
			}
			res.writeHead(200, { 'content-type': 'application/json' });
			res.end(JSON.stringify(body));
		})
	);
	const received: { alerts: { kind: string; monitor: { name: string }; message: string }[] }[] = [];
	const hook = await listen(
		createServer((req, res) => {
			let b = '';
			req.on('data', (c) => (b += c));
			req.on('end', () => (received.push(JSON.parse(b)), res.end('ok')));
		})
	);
	t.after(() => [arcane, hook].forEach((s) => s.server.close()));

	saveSettings({ ...getSettings(), groupSeconds: 0 });
	createChannel({ name: 'hook', kind: 'webhook', config: { url: hook.url }, secrets: {}, enabled: true, isDefault: true, sendRecovery: true });
	const a = createSource({ name: 'Arcane', kind: 'arcane', config: { url: arcane.url, syncSeconds: 60, autoMonitor: true, exclude: ['project:test-*'], tags: [], intervalS: 60, retries: 2 }, apiKey: 'arc_test' });

	const byName = () => new Map(listMonitors().map((m) => [m.name, m]));
	const order = ['connection', 'arcane-environment', 'arcane-container', 'arcane-project'];
	async function checkAll() {
		await syncSource(a.id);
		const all = listMonitors().sort((x, y) => order.indexOf(x.kind) - order.indexOf(y.kind));
		for (const m of all) if (getMonitor(m.id)!.enabled) record(getMonitor(m.id)!, await runCheck(getMonitor(m.id)!), false);
		await flush();
	}

	await checkAll();
	let ms = byName();
	assert.equal(ms.get('immich')?.kind, 'arcane-project');
	assert.ok(!ms.has('sonarr') || ms.get('sonarr')!.kind === 'arcane-container', 'a one-container project has no project monitor');
	assert.ok(!ms.has('test-a') && !ms.has('test-stack'), 'project:test-* skips the project and its containers');
	assert.equal(ms.get('immich')!.status, 'up');
	assert.equal(ms.get('immich')!.lastMessage, '3 of 3 up');

	// One container stops: after its retries, the project is partial, in one alert.
	states['immich-ml'] = 'exited';
	await checkAll();
	await checkAll();
	ms = byName();
	assert.equal(ms.get('immich-ml')!.status, 'down');
	assert.equal(ms.get('immich')!.status, 'partial');
	assert.equal(received.length, 1, 'one message');
	assert.deepEqual(received[0].alerts.map((x) => `${x.kind}:${x.monitor.name}`), ['partial:immich']);
	assert.match(received[0].alerts[0].message, /2 of 3 up · down: immich-ml/);

	// Back: one recovery, for the project.
	states['immich-ml'] = 'running';
	await checkAll();
	assert.equal(byName().get('immich')!.status, 'up');
	assert.equal(received.length, 2);
	assert.deepEqual(received[1].alerts.map((x) => `${x.kind}:${x.monitor.name}`), ['up:immich']);

	// Ignoring the project ignores its containers, and ones added later.
	setWatching(byName().get('immich')!, false, true);
	extra = true;
	await checkAll();
	ms = byName();
	for (const n of ['immich-server', 'immich-ml', 'immich-db', 'immich-redis']) assert.ok(ms.get(n)?.ignored, `${n} ignored`);
	assert.ok(!ms.get('sonarr')!.ignored);

	// Watching it again brings them back.
	setWatching(byName().get('immich')!, true, false);
	ms = byName();
	for (const n of ['immich', 'immich-server', 'immich-redis']) assert.ok(ms.get(n)!.enabled && !ms.get(n)!.ignored, `${n} watched again`);
});
