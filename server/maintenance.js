import { createHash, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { sql } from 'drizzle-orm';
import { refreshDueCalendars } from './calendar.js';
import { createAttachmentStorage } from './attachment-storage.js';
import { purgeAnnouncements, sweepOrphanFiles } from './announcement-cleanup.js';

const digest = text => createHash('sha256').update(text).digest();
export function createMaintenanceRouter(pool, secret = process.env.CRON_SECRET) {
  const router = Router();
  const hash = secret?.length >= 32 ? digest('Bearer ' + secret) : null;
  router.get('/:task', async (req, res, next) => {
    if (!hash || !timingSafeEqual(digest(req.get('authorization') ?? ''), hash)) {
      return res.status(401).json({ error:'Unauthorized' });
    }
    const calendar = req.params.task === 'calendar';
    if (!calendar && req.params.task !== 'cleanup') return res.status(404).json({ error:'Unknown maintenance task' });
    try {
      const result = await pool.orm.transaction(async tx => {
        const { rows:[{ claimed }] } = await tx.execute(sql`
          SELECT pg_try_advisory_xact_lock(204550, ${calendar ? 1503 : 1504}) AS claimed`);
        if (!claimed) return { skipped:true };
        if (calendar) return refreshDueCalendars(pool,{limit:4,concurrency:2});
        const purged = await purgeAnnouncements(pool);
        let files = 0;
        for (const kind of ['announcements','howtos']) {
          files += await sweepOrphanFiles(pool,kind,createAttachmentStorage(kind,{privateBlob:true}));
        }
        return { purged,files };
      });
      return res.json(result);
    } catch (error) { next(error); }
  });
  return router;
}
