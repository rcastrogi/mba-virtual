const { randomBytes, randomUUID, scrypt: scryptCallback, timingSafeEqual, createHash } = require('node:crypto');
const { promisify } = require('node:util');

const scrypt = promisify(scryptCallback);
const sessionLifetime = 8 * 60 * 60 * 1000;
const attempts = new Map();
const financialAttempts = new Map();
const recoveryAttempts = new Map();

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
  return { id: user.id, name: user.name, email: user.email, role: user.role, studentIds: user.studentIds || [], ...(user.role === 'teacher' ? { branchId: user.branchId } : {}) };
}
function createSession(user, secure, cookiePath = '/') {
  const token = randomToken();
  const session = { id: randomUUID(), userId: user.id, credentialHash: user.credential.hash, tokenHash: digest(token), csrf: randomToken(), expiresAt: Date.now() + sessionLifetime };
  return {
    session,
    cookie: `mba_session=${token}; Path=${cookiePath}; HttpOnly; SameSite=Strict; Max-Age=${sessionLifetime / 1000}${secure ? '; Secure' : ''}`
  };
}
function sessionTokenHash(req) {
  const cookie = (req.headers.cookie || '').split(';').map(value => value.trim()).find(value => value.startsWith('mba_session='));
  const token = cookie?.slice('mba_session='.length);
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  return digest(token);
}
function sessionFromRequest(req, data) {
  const hash = sessionTokenHash(req);
  return hash ? data.sessions.find(session => session.tokenHash === hash && session.expiresAt > Date.now()) || null : null;
}
function revokeSession(req, data) {
  const hash = sessionTokenHash(req);
  if (!hash) return null;
  const index = data.sessions.findIndex(session => session.tokenHash === hash);
  return index < 0 ? null : data.sessions.splice(index, 1)[0];
}
function revokeUser(userId, data) {
  const revoked = data.sessions.filter(session => session.userId === userId);
  data.sessions = data.sessions.filter(session => session.userId !== userId);
  return revoked;
}
function clearCookie(secure, cookiePath = '/') {
  return `mba_session=; Path=${cookiePath}; HttpOnly; SameSite=Strict; Max-Age=0${secure ? '; Secure' : ''}`;
}
function allowLimitedAttempt(address, entries) {
  const now = Date.now();
  for (const [key, entry] of entries) if (entry.until <= now) entries.delete(key);
  const key = address || 'unknown';
  const entry = entries.get(key);
  if (entry && entry.count >= 12) return false;
  if (entry) entry.count++;
  else entries.set(key, { count: 1, until: now + 10 * 60 * 1000 });
  return true;
}
const allowAttempt = address => allowLimitedAttempt(address, attempts);
const allowFinancialAttempt = userId => allowLimitedAttempt(userId, financialAttempts);
const allowRecoveryAttempt = address => allowLimitedAttempt(address, recoveryAttempts);
module.exports = { randomToken, digest, validPassword, hashPassword, checkPassword, publicUser, createSession, sessionTokenHash, sessionFromRequest, revokeSession, revokeUser, clearCookie, allowAttempt, allowFinancialAttempt, allowRecoveryAttempt };
