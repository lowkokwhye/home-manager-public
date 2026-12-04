import { createHash, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { sql } from 'drizzle-orm';
import { sameOrigin } from './routes.js';
import { hashPassword, normalizeEmail, validNewPassword } from './security.js';

const digest = value => createHash('sha256').update(value).digest();
const tokenFormat = /^[a-f0-9]{64}$/i;
const hasUsers = async db => (await db.execute(sql`SELECT EXISTS(SELECT 1 FROM users) AS present`)).rows[0].present;

export function createSetupRouter(db, token = process.env.SETUP_TOKEN) {
  const router = Router();
  const enabled = db.dialect === 'postgresql' && tokenFormat.test(token ?? '');
  const expected = enabled ? digest(token) : null;
  router.get('/', async (_req, res, next) => {
    try {
      return res.json({ available: enabled && !(await hasUsers(db.orm)) });
    } catch (error) { next(error); }
  });
  router.post('/', async (req, res, next) => {
    if (!enabled) return res.status(404).json({ error: 'Setup is not available' });
    if (!sameOrigin(req) || req.get('sec-fetch-site') === 'cross-site') return res.status(403).json({ error: 'Open setup from this site' });
    const supplied = req.get('x-setup-token') ?? '';
    if (!tokenFormat.test(supplied) || !timingSafeEqual(digest(supplied), expected)) {
      return res.status(403).json({ error: 'Invalid setup token' });
    }

    const { email: rawEmail, name, household, password } = req.body ?? {};
    const email = typeof rawEmail === 'string' ? normalizeEmail(rawEmail) : '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 ||
        typeof name !== 'string' || !name.trim() || name.trim().length > 120 ||
        typeof household !== 'string' || !household.trim() || household.trim().length > 120 ||
        !validNewPassword(password)) {
      return res.status(400).json({ error: 'Enter a valid email, name, household and password (8+ characters, upper and lower case, and a digit)' });
    }
    try {
      if (await hasUsers(db.orm)) return res.status(409).json({ error: 'Setup is already complete' });
      const hash = await hashPassword(password);
      const created = await db.orm.transaction(async tx => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(204550, 1502)`);
        if (await hasUsers(tx)) return false;
        const { rows: [{ id: userId }] } = await tx.execute(sql`
          INSERT INTO users(email,display_name,password_hash) VALUES(${email},${name.trim()},${hash}) RETURNING id`);
        const { rows: [{ id: householdId }] } = await tx.execute(sql`
          INSERT INTO households(name,created_by) VALUES(${household.trim()},${userId}) RETURNING id`);
        await tx.execute(sql`INSERT INTO household_memberships(household_id,user_id,role) VALUES(${householdId},${userId},'admin')`);
        return true;
      });
      if (!created) return res.status(409).json({ error: 'Setup is already complete' });
      return res.status(201).json({ ok: true });
    } catch (error) { next(error); }
  });
  return router;
}
