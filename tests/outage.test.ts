/**
 * The whole path with fake Pangolin and Arcane servers and a webhook to catch notifications:
 * discovery creates and links monitors; when the Docker host goes away (Arcane unreachable, its
 * Newt site offline), one message goes out naming the roots, with the rest listed under them; when
 * it's back, one recovery.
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
import { createChannel, createSource, getMonitor, getSettings, listMonitors, saveSettings } from '../src/lib/server/store.ts';

type Handler = (path: string, headers: Record<string, string | string[] | undefined>) => { status: number; body: unknown };

/** A fake API: each request answered by `h` as JSON. */
async function serve(h: Handler): Promise<{ url: string; server: Server }> {
	return listen(
		createServer((req, res) => {
			const out = h(req.url ?? '', req.headers);
			res.writeHead(out.status, { 'content-type': 'application/json' });
			res.end(JSON.stringify(out.body));
		})
	);
}

async function listen(server: Server): Promise<{ url: string; server: Server }> {
	await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
	return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server };
}

test('a host going down is one alert, and coming back is one recovery', async (t) => {
	let hostUp = true;

	const arcane = await serve((path, headers) => {
		if (!hostUp) return { status: 503, body: { message: 'down' } };
		assert.equal(headers['x-api-key'], 'arc_test');
		if (path.startsWith('/api/agents?')) return { status: 200, body: { success: true, data: [{ id: '0', name: 'hp', status: 'online', enabled: true }] } };
		if (path.startsWith('/api/agents/0/containers')) {
			return {
				status: 200,
				body: {
					success: true,
					data: [
						{ id: 'a1', names: ['/jellyfin'], image: 'jellyfin/jellyfin', state: 'running', status: 'Up 2 hours (healthy)', created: 0, labels: { 'com.docker.compose.project': 'media', 'vigil.tags': 'media' }, ports: [{ privatePort: 8096, publicPort: 8096, type: 'tcp' }] },
						{ id: 'a2', names: ['/sonarr'], image: 'linuxserver/sonarr', state: 'running', status: 'Up 2 hours', created: 0, labels: {}, ports: [] },
						{ id: 'a3', names: ['/watchtower'], image: 'containrrr/watchtower', state: 'running', status: 'Up', created: 0, labels: { 'vigil.ignore': 'true' }, ports: [] }
					]
				}
			};
		}
		return { status: 404, body: { message: 'no' } };
	});

	const pangolin = await serve((path, headers) => {
		assert.equal(headers.authorization, 'Bearer key.secret');
		if (path.startsWith('/org/home/sites')) return { status: 200, body: { data: { sites: [{ siteId: 1, niceId: 'hp', name: 'hp', type: 'newt', online: hostUp }], pagination: { total: 1 } } } };
		if (path.startsWith('/org/home/resources')) {
			return {
				status: 200,
				body: {
					data: {
						resources: [{ resourceId: 7, niceId: 'jf', name: 'Jellyfin', ssl: true, fullDomain: 'jf.example.com', proxyPort: null, enabled: true, mode: 'http', targets: [{ targetId: 1, ip: 'jellyfin', port: 8096, enabled: true, siteId: 1 }] }],
						pagination: { total: 1 }
					}
				}
			};
		}
		return { status: 404, body: { message: 'no' } };
	});

	// The webhook channel's end: every notification body.
	const received: unknown[] = [];
	const hook = await listen(
		createServer((req, res) => {
			let body = '';
			req.on('data', (c) => (body += c));
			req.on('end', () => {
				received.push(JSON.parse(body));
				res.end('ok');
			});
		})
	);
	t.after(() => [arcane, pangolin, hook].forEach((s) => s.server.close()));

	saveSettings({ ...getSettings(), groupSeconds: 0 });
	createChannel({ name: 'hook', kind: 'webhook', config: { url: hook.url }, secrets: {}, enabled: true, isDefault: true, sendRecovery: true });
	const base = { syncSeconds: 60, autoMonitor: true, exclude: [], tags: [], intervalS: 60, retries: 2 };
	const a = createSource({ name: 'Arcane', kind: 'arcane', config: { ...base, url: arcane.url }, apiKey: 'arc_test' });
	const p = createSource({ name: 'Pangolin', kind: 'pangolin', config: { ...base, url: pangolin.url, orgId: 'home', checkPublic: false }, apiKey: 'key.secret' });

	// Arcane first, so Pangolin's targets can be matched to its containers.
	assert.equal((await syncSource(a.id)).error, null);
	assert.equal((await syncSource(p.id)).error, null);

	const byName = () => new Map(listMonitors().map((m) => [m.name, m]));
	let ms = byName();
	assert.ok(!ms.has('watchtower'), 'vigil.ignore=true is skipped');
	assert.deepEqual(ms.get('jellyfin')?.tags, ['media'], 'vigil.tags label');
	const resource = ms.get('Jellyfin')!;
	assert.equal(resource.kind, 'pangolin-resource');
	assert.ok(resource.dependsOn.includes(ms.get('jellyfin')!.id), 'resource depends on the container its target names');
	assert.ok(resource.dependsOn.includes(ms.get('hp')!.id) || [...ms.values()].some((m) => m.kind === 'pangolin-site' && resource.dependsOn.includes(m.id)), 'and on its site');

	/** Every monitor checked once, parents first (as syncs would). */
	const order = ['connection', 'arcane-environment', 'pangolin-site', 'arcane-container', 'pangolin-resource'];
	async function checkAll() {
		const all = listMonitors().sort((x, y) => order.indexOf(x.kind) - order.indexOf(y.kind));
		for (const m of all) record(getMonitor(m.id)!, await runCheck(getMonitor(m.id)!), false);
	}

	await checkAll();
	ms = byName();
	assert.ok([...ms.values()].every((m) => m.status === 'up'), 'all up at first: ' + [...ms.values()].filter((m) => m.status !== 'up').map((m) => `${m.name}=${m.status}`).join(', '));
	await flush();
	assert.equal(received.length, 0, 'nothing to say while everything is up');

	// The host goes away.
	hostUp = false;
	await syncSource(a.id);
	await syncSource(p.id);
	await checkAll();
	await checkAll();
	await flush();

	assert.equal(received.length, 1, 'one message for the whole outage');
	const msg = received[0] as { title: string; alerts: { kind: string; monitor: { name: string }; affected: string[] }[] };
	const roots = msg.alerts.map((x) => x.monitor.name).sort();
	assert.deepEqual(roots, ['Arcane', 'hp'], `roots: ${roots.join(', ')}`);
	const affected = msg.alerts.flatMap((x) => x.affected).sort();
	for (const name of ['jellyfin', 'sonarr', 'Jellyfin']) assert.ok(affected.includes(name), `${name} listed as affected: ${affected.join(', ')}`);

	// Checks while it stays down don't send anything new.
	await checkAll();
	await flush();
	assert.equal(received.length, 1);

	// Back.
	hostUp = true;
	await syncSource(a.id);
	await syncSource(p.id);
	await checkAll();
	await flush();
	assert.equal(received.length, 2, 'one recovery message');
	const back = received[1] as { alerts: { kind: string; monitor: { name: string } }[] };
	assert.deepEqual(back.alerts.map((x) => `${x.kind}:${x.monitor.name}`).sort(), ['up:Arcane', 'up:hp']);
});
