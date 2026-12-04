import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import argon2 from 'argon2';
// New passwords: at least 8 characters, with upper- and lowercase letters and a digit.
// Symbols are optional and accepted; existing password hashes remain valid.
export const validNewPassword = value => typeof value === 'string' && value.length >= 8 && value.length <= 1024 && /[A-Z]/.test(value) && /[a-z]/.test(value) && /[0-9]/.test(value);
export const SESSION_COOKIE = 'hm_session';
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 7;
export const normalizeEmail = (value) => String(value ?? '').trim().toLowerCase();
export async function hashPassword(password) {
  return argon2.hash(password, { type: argon2.argon2id, memoryCost: 65536, timeCost: 3, parallelism: 1 });
}
export async function verifyPassword(hash, password) {
  try { return await argon2.verify(hash, password); } catch { return false; }
}
export function newSessionToken() { return randomBytes(32).toString('hex'); }
export function tokenHash(token) { return createHash('sha256').update(token).digest('hex'); }
export function safeTokenEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== 64 || b.length !== 64) return false;
  return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}
export function sessionCookie(token, secure = false) {
  return [SESSION_COOKIE + '=' + encodeURIComponent(token), 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=' + SESSION_MAX_AGE_SECONDS, ...(secure ? ['Secure'] : [])].join('; ');
}
export function clearSessionCookie(secure = false) {
  return [SESSION_COOKIE + '=', 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0', ...(secure ? ['Secure'] : [])].join('; ');
}
