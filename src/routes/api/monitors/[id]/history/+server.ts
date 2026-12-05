import { json } from '@sveltejs/kit';
import { handler, NotFound } from '#lib/server/http.ts';
import { beatsSince, getMonitor, hourlySince } from '#lib/server/store.ts';
import type { RequestHandler } from './$types';

const RANGES = { '1h': 3600_000, '24h': 86400_000, '7d': 7 * 86400_000, '30d': 30 * 86400_000, '90d': 90 * 86400_000, '1y': 365 * 86400_000 } as const;

/** Response times: every check up to a day, hourly averages beyond. */
export const GET: RequestHandler = handler(({ params, url }) => {
	if (!getMonitor(params.id)) throw new NotFound('No such monitor');
	const range = (url.searchParams.get('range') ?? '24h') as keyof typeof RANGES;
	const span = RANGES[range] ?? RANGES['24h'];
	const since = Date.now() - span;
	if (span <= RANGES['24h']) return json({ kind: 'beats', points: beatsSince(params.id, since) });
	return json({ kind: 'hourly', points: hourlySince(params.id, since) });
});
