// Recovery for a forgotten password: docker compose exec reelhouse node reset-password.js <username>
import { randomBytes, scryptSync } from 'node:crypto';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const username = process.argv[2];
const db = new DatabaseSync(path.join(process.env.CONFIG_DIR || 'dev-data/config', 'reelhouse.db'));
db.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON');
const user = username && db.prepare('SELECT id FROM users WHERE username = ?').get(username);
if (!user) {
	const names = db.prepare('SELECT username FROM users').all().map((u) => u.username);
	console.error(`Usage: node reset-password.js <username>\nExisting users: ${names.join(', ') || 'none'}`);
	process.exit(1);
}
const password = randomBytes(12).toString('base64url');
const salt = randomBytes(16);
// Same format as src/lib/server/auth.ts.
db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(`${salt.toString('hex')}:${scryptSync(password, salt, 64).toString('hex')}`, user.id);
db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
console.log(`New password for ${username}: ${password}\nSign in and change it under your account.`);
