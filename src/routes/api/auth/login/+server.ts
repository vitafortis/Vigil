import { json } from '@sveltejs/kit';
import { getAuthSettings } from '#lib/server/auth-config.ts';
import { startSession, throttled } from '#lib/server/auth.ts';
import { hashPassword, verifyPassword } from '#lib/server/crypto.ts';
import { findUserByEmail, getPasswordHash } from '#lib/server/store.ts';
import type { RequestHandler } from './$types';

// Verified against when the user doesn't exist, so timing doesn't reveal valid emails.
const DUMMY_HASH = hashPassword('vigil-dummy-password');

export const POST: RequestHandler = async ({ request, cookies, locals, getClientAddress }) => {
	if (throttled(getClientAddress())) return json({ message: 'Too many attempts — wait a few minutes' }, { status: 429 });
	const { email, password } = await request.json().catch(() => ({}));
	if (typeof email !== 'string' || typeof password !== 'string') return json({ message: 'Incorrect email or password' }, { status: 401 });
	const user = findUserByEmail(email);
	const hash = user ? getPasswordHash(user.id) : undefined;
	const ok = verifyPassword(password, hash ?? DUMMY_HASH) && !!hash;
	if (!user || !ok) return json({ message: 'Incorrect email or password' }, { status: 401 });
	// With password sign-in off, only admins keep it (at /login?local), for when single sign-on is down.
	const s = getAuthSettings();
	if (!s.passwordForm && s.oidc.enabled && user.role !== 'admin') return json({ message: 'Sign in with single sign-on' }, { status: 403 });
	startSession(cookies, user.id, locals.secure);
	return json({ ok: true });
};
