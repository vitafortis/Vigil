/**
 * Who may change what, in one place for the server (which enforces it) and the pages (which hide
 * what you can't do). Admins: everything. Members: monitors, maintenance and status pages.
 * Viewers: look, change nothing. Connections, notifications, people and settings are for admins.
 */
import type { UserRole } from './types.ts';

export const ROLE_LABEL: Record<UserRole, string> = { admin: 'Admin', member: 'Member', viewer: 'Viewer' };

/** Changes anyone signed in may make to their own things. */
const OWN = [/^\/api\/auth\//, /^\/api\/account$/];
/** Changes a member may make. */
const MEMBER = [/^\/api\/monitors(\/|$)/, /^\/api\/maintenance(\/|$)/, /^\/api\/status-pages(\/|$)/];

export const canEditMonitors = (role: UserRole | undefined) => role === 'admin' || role === 'member';
export const isAdmin = (role: UserRole | undefined) => role === 'admin';

/** Why `role` may not make this API request, or null when they may. Reads are open to anyone signed in. */
export function apiDenied(role: UserRole | undefined, method: string, path: string): string | null {
	if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return null;
	if (!role) return 'Not signed in';
	if (role === 'admin' || OWN.some((r) => r.test(path))) return null;
	if (role === 'viewer') return 'You have view-only access to Vigil.';
	if (MEMBER.some((r) => r.test(path))) return null;
	return 'Only an admin can change this.';
}
