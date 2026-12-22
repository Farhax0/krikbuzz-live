import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { hashPassword, query, setting } from './db.js';
import { HttpError } from './errors.js';

let secret;
const jwtSecret = async () => (secret ??= process.env.JWT_SECRET || (await setting('jwt_secret')));
const publicUser = (u) => ({ id: u.id, email: u.email, name: u.name, role: u.role });
const issue = async (user) => ({
  token: jwt.sign({ sub: user.id }, await jwtSecret(), { algorithm: 'HS256', expiresIn: '7d' }), user: publicUser(user),
});

function verify(password, stored) {
  const [salt, hash] = stored.split(':').map((s) => Buffer.from(s, 'base64'));
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, hash.length, (err, key) =>
      err ? reject(err) : resolve(crypto.timingSafeEqual(key, hash)));
  });
}

export async function signup(body = {}) {
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) throw new HttpError(400, 'Enter a valid email address');
  if (typeof body.password !== 'string' || body.password.length < 8 || body.password.length > 200) {
    throw new HttpError(400, 'Use a password of at least 8 characters');
  }
  if (!name || name.length > 40) throw new HttpError(400, 'Enter a name of up to 40 characters');
  // The role is never read from the request: everyone who signs up is a fan.
  const { rows } = await query(
    `insert into users (email, name, password_hash) values ($1,$2,$3) on conflict (email) do nothing returning *`,
    [email, name, await hashPassword(body.password)]);
  if (!rows[0]) throw new HttpError(409, 'An account with this email already exists');
  return issue(rows[0]);
}

const DUMMY = await hashPassword('no such user');

export async function login(body = {}) {
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password.slice(0, 200) : '';
  const key = `login:${email}`;
  const recent = await query(`select count(*) as n from rate_hits where key = $1 and at > now() - interval '10 minutes'`, [key]);
  if (recent.rows[0].n >= 10) throw new HttpError(429, 'Too many failed attempts. Try again in a few minutes');
  const { rows } = await query('select * from users where email = $1', [email]);
  // Hash even when the user is unknown, so timing doesn't reveal which emails exist.
  const ok = await verify(password, rows[0]?.password_hash ?? DUMMY);
  if (!rows[0] || !ok) {
    await query('insert into rate_hits (key) values ($1)', [key]);
    throw new HttpError(401, 'Wrong email or password');
  }
  return issue(rows[0]);
}

export async function userFrom(req) {
  const token = /^Bearer (.+)$/i.exec(req.headers.authorization ?? '')?.[1];
  if (!token) return null;
  let sub;
  try {
    ({ sub } = jwt.verify(token, await jwtSecret(), { algorithms: ['HS256'] }));
  } catch {
    throw new HttpError(401, 'Your session has expired. Log in again');
  }
  // Read from the database each time, so a role change applies at once.
  const { rows } = await query('select * from users where id = $1', [sub]);
  if (!rows[0]) throw new HttpError(401, 'This account no longer exists');
  return publicUser(rows[0]);
}

export const requireUser = async (req, _res, next) => {
  req.user = await userFrom(req);
  if (!req.user) throw new HttpError(401, 'Log in first');
  next();
};
export const requireAdmin = async (req, _res, next) => {
  if (req.user.role !== 'admin') throw new HttpError(403, 'Only an admin can do that');
  next();
};
