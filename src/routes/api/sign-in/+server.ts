import { json } from '@sveltejs/kit';
import { getAuthSettings, saveAuthSettings } from '#lib/server/auth-config.ts';
import { body, handler, requireAdmin } from '#lib/server/http.ts';
import { parseAuthSettings } from '#lib/server/input.ts';
import { discover } from '#lib/server/oidc.ts';
import { logActivity } from '#lib/server/store.ts';
import type { RequestHandler } from './$types';

/** Saves sign-in settings. clientSecret: a new one, null to remove it, absent to keep it. */
export const PUT: RequestHandler = handler(async ({ locals, request }) => {
	requireAdmin(locals);
	const b = await body(request);
	const s = parseAuthSettings(b);
	// A wrong issuer would only show up at the next sign-in; catch it now.
	if (s.oidc.enabled) await discover(s.oidc.issuer, true);
	const secret = b.clientSecret === null ? null : typeof b.clientSecret === 'string' && b.clientSecret.trim() ? b.clientSecret.trim() : undefined;
	saveAuthSettings(s, secret);
	logActivity('settings.sign-in', { actor: locals.user?.email });
	return json({ settings: getAuthSettings() });
});
