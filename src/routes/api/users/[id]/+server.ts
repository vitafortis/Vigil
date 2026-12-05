import { json } from '@sveltejs/kit';
import { hashPassword } from '#lib/server/crypto.ts';
import { BadRequest, body, handler, NotFound, requireAdmin } from '#lib/server/http.ts';
import { countAdmins, deleteUser, deleteUserAuthSessions, findUserByEmail, getUser, logActivity, updateUser } from '#lib/server/store.ts';
import type { UserRole } from '#lib/types.ts';
import type { RequestHandler } from './$types';

/** One change to someone: role (which then stays, for SSO users), back to the rules, password, email. */
export const PATCH: RequestHandler = handler(async ({ params, request, locals }) => {
	requireAdmin(locals);
	const u = getUser(params.id);
	if (!u) throw new NotFound('No such user');
	const b = await body(request);
	if (typeof b.role === 'string') {
		if (!['admin', 'member', 'viewer'].includes(b.role)) throw new BadRequest('Unknown role');
		const role = b.role as UserRole;
		if (u.role === 'admin' && role !== 'admin' && countAdmins() <= 1) throw new BadRequest('Keep at least one admin');
		updateUser(u.id, { role, rolePinned: u.source !== 'local' });
		logActivity('user.role', { actor: locals.user?.email, target: u.email, detail: role });
	}
	if (b.followRules === true) updateUser(u.id, { rolePinned: false });
	if (typeof b.password === 'string') {
		if (b.password.length < 8) throw new BadRequest('Use at least 8 characters for the password');
		updateUser(u.id, { passwordHash: hashPassword(b.password) });
		deleteUserAuthSessions(u.id);
		logActivity('user.password', { actor: locals.user?.email, target: u.email });
	}
	if (typeof b.email === 'string' && b.email.trim() !== u.email) {
		const taken = findUserByEmail(b.email);
		if (taken && taken.id !== u.id) throw new BadRequest(`${b.email} is already someone else's`);
		updateUser(u.id, { email: b.email.trim() });
	}
	return json(getUser(u.id));
});

export const DELETE: RequestHandler = handler(({ params, locals }) => {
	requireAdmin(locals);
	const u = getUser(params.id);
	if (!u) throw new NotFound('No such user');
	if (u.id === locals.user?.id) throw new BadRequest("You can't remove your own account");
	if (u.role === 'admin' && countAdmins() <= 1) throw new BadRequest('Keep at least one admin');
	deleteUser(u.id);
	logActivity('user.remove', { actor: locals.user?.email, target: u.email });
	return json({ ok: true });
});
