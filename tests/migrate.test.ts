/** A database from before webhook URLs were plain settings: opening it moves them out of the secrets. */
import { dataDir } from './env.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { encrypt } from '../src/lib/server/crypto.ts';

test("a Slack channel's encrypted webhook URL becomes its config.url", async () => {
	const old = new DatabaseSync(join(dataDir, 'vigil.db'));
	old.exec(`CREATE TABLE channels (id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, config TEXT NOT NULL DEFAULT '{}', secret TEXT,
		enabled INTEGER NOT NULL DEFAULT 1, is_default INTEGER NOT NULL DEFAULT 1, send_recovery INTEGER NOT NULL DEFAULT 1, last_sent_at TEXT, last_error TEXT, created_at TEXT NOT NULL)`);
	const insert = old.prepare('INSERT INTO channels (id, name, kind, secret, created_at) VALUES (?, ?, ?, ?, ?)');
	insert.run('c1', 'Slack', 'slack', encrypt(JSON.stringify({ webhook: 'https://hooks.slack.com/services/T/B/x' }), 'channel:c1'), new Date().toISOString());
	insert.run('c2', 'Gotify', 'gotify', encrypt(JSON.stringify({ token: 'tok' }), 'channel:c2'), new Date().toISOString());
	old.close();

	const { getChannel, getChannelSecrets } = await import('../src/lib/server/store.ts');
	assert.equal(getChannel('c1')?.config.url, 'https://hooks.slack.com/services/T/B/x');
	assert.deepEqual(getChannelSecrets('c1'), {});
	assert.deepEqual(getChannelSecrets('c2'), { token: 'tok' }, 'other secrets stay');
});
