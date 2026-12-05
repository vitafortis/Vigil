import { json } from '@sveltejs/kit';
import { body, handler, requireAdmin, str } from '#lib/server/http.ts';
import { parseChannel } from '#lib/server/input.ts';
import { sendTest } from '#lib/server/notify/index.ts';
import { getChannel, getChannelSecrets } from '#lib/server/store.ts';
import type { ChannelSecrets } from '#lib/types.ts';
import type { RequestHandler } from './$types';

/** Sends a test with the settings in the form (an edit's blank secrets are the stored ones). */
export const POST: RequestHandler = handler(async ({ request, locals }) => {
	requireAdmin(locals);
	const b = await body(request);
	const id = str(b, 'id', { max: 100 });
	const existing = id ? getChannel(id) : undefined;
	const input = parseChannel(b, existing?.kind);
	const secrets: ChannelSecrets = { ...(existing ? getChannelSecrets(existing.id) : {}) };
	for (const [k, v] of Object.entries(input.secrets)) if (v !== undefined) secrets[k as keyof ChannelSecrets] = v || undefined;
	try {
		await sendTest({ ...input, id: id ?? 'test', secrets: [], lastSentAt: null, lastError: null, createdAt: '' }, secrets);
	} catch (err) {
		return json({ message: err instanceof Error ? err.message : String(err) }, { status: 400 });
	}
	return json({ ok: true });
});
