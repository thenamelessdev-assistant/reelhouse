import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { all, get, run, transaction } from './db.ts';

const scryptAsync = promisify(scrypt) as (password: string, salt: Buffer, length: number) => Promise<Buffer>;

export const SESSION_COOKIE = 'reelhouse_session';
export const SESSION_DAYS = 30;

export interface User {
	id: number;
	username: string;
	isAdmin: boolean;
	libraryIds: number[] | null;
	audioLanguage: string;
	subtitleLanguage: string;
	autoplay: boolean;
	liveTv: boolean;
}

interface UserRow {
	id: number;
	username: string;
	password_hash: string;
	is_admin: number;
	library_ids: string | null;
	audio_language: string;
	subtitle_language: string;
	autoplay: number;
	live_tv: number;
}

const toUser = (r: UserRow): User => ({
	id: r.id,
	username: r.username,
	isAdmin: !!r.is_admin,
	libraryIds: r.is_admin || !r.library_ids ? null : JSON.parse(r.library_ids),
	audioLanguage: r.audio_language,
	subtitleLanguage: r.subtitle_language,
	autoplay: !!r.autoplay,
	liveTv: !!(r.is_admin || r.live_tv)
});

export async function hashPassword(password: string) {
	const salt = randomBytes(16);
	return `${salt.toString('hex')}:${(await scryptAsync(password, salt, 64)).toString('hex')}`;
}

export async function verifyPassword(password: string, stored: string) {
	const [salt, hash] = stored.split(':');
	if (!salt || !hash) return false;
	const expected = Buffer.from(hash, 'hex');
	const actual = await scryptAsync(password, Buffer.from(salt, 'hex'), expected.length);
	return timingSafeEqual(actual, expected);
}

export function validateCredentials(username: string, password: string): string | null {
	if (!/^[\p{L}\p{N} ._-]{1,32}$/u.test(username)) return 'Username must be 1-32 letters, numbers, spaces, dots, dashes or underscores.';
	return validatePassword(password);
}

export function validatePassword(password: string): string | null {
	if (password.length < 8) return 'Password must be at least 8 characters.';
	if (password.length > 200) return 'Password is too long.';
	return null;
}

export const userCount = () => get<{ n: number }>('SELECT COUNT(*) AS n FROM users')!.n;

export async function createUser(username: string, password: string, isAdmin: boolean, libraryIds: number[] | null = null, liveTv = true) {
	const hash = await hashPassword(password);
	const result = run(
		'INSERT INTO users (username, password_hash, is_admin, library_ids, live_tv, created_at) VALUES (?, ?, ?, ?, ?, ?)',
		username, hash, isAdmin ? 1 : 0, libraryIds ? JSON.stringify(libraryIds) : null, liveTv ? 1 : 0, Date.now()
	);
	return Number(result.lastInsertRowid);
}

/** The first account, created atomically so two visitors cannot both claim admin. */
export async function createFirstAdmin(username: string, password: string): Promise<number | null> {
	const hash = await hashPassword(password);
	return transaction(() => {
		if (userCount() > 0) return null;
		const result = run('INSERT INTO users (username, password_hash, is_admin, created_at) VALUES (?, ?, 1, ?)', username, hash, Date.now());
		return Number(result.lastInsertRowid);
	});
}

export const listUsers = () => all<UserRow>('SELECT * FROM users ORDER BY username').map((r) => ({ ...toUser(r), storedLiveTv: !!r.live_tv, storedLibraryIds: r.library_ids ? (JSON.parse(r.library_ids) as number[]) : null }));

export async function setPassword(userId: number, password: string) {
	const hash = await hashPassword(password);
	run('UPDATE users SET password_hash = ? WHERE id = ?', hash, userId);
	run('DELETE FROM sessions WHERE user_id = ?', userId);
}

// Verified against when the user does not exist, so timing does not reveal usernames.
const dummyHash = hashPassword(randomBytes(16).toString('hex'));

export async function authenticate(username: string, password: string): Promise<User | null> {
	const row = get<UserRow>('SELECT * FROM users WHERE username = ?', username);
	const ok = await verifyPassword(password, row?.password_hash ?? (await dummyHash));
	return row && ok ? toUser(row) : null;
}

export async function checkPassword(userId: number, password: string) {
	const row = get<UserRow>('SELECT * FROM users WHERE id = ?', userId);
	return !!row && verifyPassword(password, row.password_hash);
}

const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');

export function createSession(userId: number): string {
	const token = randomBytes(32).toString('base64url');
	run('DELETE FROM sessions WHERE expires_at < ?', Date.now());
	run('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)', tokenHash(token), userId, Date.now() + SESSION_DAYS * 86_400_000);
	return token;
}

export function sessionUser(token: string): User | null {
	const row = get<UserRow>(
		'SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?',
		tokenHash(token), Date.now()
	);
	return row ? toUser(row) : null;
}

export const deleteSession = (token: string) => run('DELETE FROM sessions WHERE token_hash = ?', tokenHash(token));

const failures = new Map<string, { count: number; until: number }>();
const WINDOW = 5 * 60_000;

export function loginBlocked(key: string) {
	const f = failures.get(key);
	return !!f && f.until > Date.now() && f.count >= 10;
}

export function recordLogin(key: string, ok: boolean) {
	if (ok) return void failures.delete(key);
	if (failures.size > 10_000) failures.clear();
	const f = failures.get(key);
	if (f && f.until > Date.now()) f.count++;
	else failures.set(key, { count: 1, until: Date.now() + WINDOW });
}
