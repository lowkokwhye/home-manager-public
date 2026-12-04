import test from 'node:test';
import assert from 'node:assert/strict';
import {hashPassword,verifyPassword,newSessionToken,tokenHash,sessionCookie} from '../server/auth/security.js';
test('argon2 password verification',async()=>{const h=await hashPassword('Example-strong-passphrase-2026');assert.equal(await verifyPassword(h,'Example-strong-passphrase-2026'),true);assert.equal(await verifyPassword(h,'wrong'),false);assert.ok(!h.includes('Example-strong-passphrase-2026'))});
test('opaque session token and cookie properties',()=>{const t=newSessionToken();assert.match(t,/^[a-f0-9]{64}$/);assert.equal(tokenHash(t).length,64);assert.ok(sessionCookie(t,true).includes('HttpOnly'));assert.ok(sessionCookie(t,true).includes('Secure'));assert.ok(sessionCookie(t,true).includes('SameSite=Lax'))});
