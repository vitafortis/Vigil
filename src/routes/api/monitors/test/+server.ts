import { json } from '@sveltejs/kit';
import { runCheck } from '#lib/server/checks/index.ts';
import { body, handler, requireEditor } from '#lib/server/http.ts';
import { parseMonitor } from '#lib/server/input.ts';
import { getSettings } from '#lib/server/store.ts';
import type { Monitor } from '#lib/types.ts';
import type { RequestHandler } from './$types';

/** Runs a check once with unsaved settings, to try them out. */
export const POST: RequestHandler = handler(async ({ request, locals }) => {
	requireEditor(locals);
	const input = parseMonitor(await body(request), getSettings());
	const r = await runCheck({ ...input, id: 'test', sourceId: null, externalId: null, discovered: false, facts: {} } as unknown as Monitor);
	return json(r);
});
