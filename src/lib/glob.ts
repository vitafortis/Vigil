/** "jelly*", "*-backup", "db?": case-insensitive whole-name match. A pattern without * or ? matches exactly. */
export function globMatch(pattern: string, value: string): boolean {
	const p = pattern.trim();
	if (!p) return false;
	const re = new RegExp(`^${p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i');
	return re.test(value);
}

export const anyGlob = (patterns: string[], value: string) => patterns.some((p) => globMatch(p, value));
