const { randomBytes, randomUUID, scrypt: scryptCallback, timingSafeEqual, createHash } = require('node:crypto');
const { promisify } = require('node:util');

const scrypt = promisify(scryptCallback);
const sessionLifetime = 8 * 60 * 60 * 1000;
const sessions = new Map();
const attempts = new Map();

function randomToken() {
  return randomBytes(32).toString('base64url');
}
function digest(value) {
  return createHash('sha256').update(value).digest('hex');
}
function validPassword(password) {
  return typeof password === 'string' && password.length >= 8 && Buffer.byteLength(password, 'utf8') <= 1024;
}
async function hashPassword(password) {
  if (!validPassword(password)) throw new Error('A senha deve ter pelo menos 8 caracteres e no máximo 1024 bytes.');
  const salt = randomBytes(16).toString('hex');
  const key = await scrypt(password, salt, 64);
  return { algorithm: 'scrypt', salt, hash: key.toString('hex') };
}
async function checkPassword(password, credential) {
  if (typeof password !== 'string' || Buffer.byteLength(password, 'utf8') > 1024) return false;
  if (!credential || credential.algorithm !== 'scrypt' || !/^[0-9a-f]{32}$/.test(credential.salt) ||
      !/^[0-9a-f]{128}$/.test(credential.hash)) return false;
  const key = await scrypt(password, credential.salt, 64);
  return timingSafeEqual(key, Buffer.from(credential.hash, 'hex'));
}
function publicUser(user) {
  return { id: user.id, name: user.name, email: user.email, role: user.role, studentIds: user.studentIds || [] };
}
function createSession(user, secure, cookiePath = '/') {
  for (const [key, entry] of sessions) if (entry.expiresAt <= Date.now()) sessions.delete(key);
  const token = randomToken();
  const session = { id: randomUUID(), userId: user.id, csrf: randomToken(), expiresAt: Date.now() + sessionLifetime };
  sessions.set(digest(token), session);
  return {
    session,
    cookie: `mba_session=${token}; Path=${cookiePath}; HttpOnly; SameSite=Strict; Max-Age=${sessionLifetime / 1000}${secure ? '; Secure' : ''}`
  };
}
function sessionFromRequest(req) {
  const cookie = (req.headers.cookie || '').split(';').map(value => value.trim()).find(value => value.startsWith('mba_session='));
  const token = cookie?.slice('mba_session='.length);
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const key = digest(token);
  const session = sessions.get(key);
  if (!session) return null;
  if (session.expiresAt <= Date.now()) { sessions.delete(key); return null; }
  return session;
}
function revokeSession(req) {
  const session = sessionFromRequest(req);
  if (!session) return null;
  for (const [key, value] of sessions) if (value === session) sessions.delete(key);
  return session;
}
function revokeUser(userId) {
  const revoked = [];
  for (const [key, session] of sessions) {
    if (session.userId === userId) { sessions.delete(key); revoked.push(session); }
  }
  return revoked;
}
function clearCookie(secure, cookiePath = '/') {
  return `mba_session=; Path=${cookiePath}; HttpOnly; SameSite=Strict; Max-Age=0${secure ? '; Secure' : ''}`;
}
function allowAttempt(address) {
  const now = Date.now();
  for (const [key, entry] of attempts) if (entry.until <= now) attempts.delete(key);
  const key = address || 'unknown';
  const entry = attempts.get(key);
  if (entry && entry.count >= 12) return false;
  if (entry) entry.count++;
  else attempts.set(key, { count: 1, until: now + 10 * 60 * 1000 });
  return true;
}
module.exports = { randomToken, digest, validPassword, hashPassword, checkPassword, publicUser, createSession, sessionFromRequest, revokeSession, revokeUser, clearCookie, allowAttempt };
