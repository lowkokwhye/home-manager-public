import { createPostgresDatabase } from './postgres.js';
import { createApp } from './app.js';
import { startCalendarScheduler } from './calendar.js';
import { startAnnouncementCleanup } from './announcement-cleanup.js';

const port = Number(process.env.PORT || 3080);
const pool = createPostgresDatabase();
const app = createApp(pool);
startCalendarScheduler(pool);
startAnnouncementCleanup(pool);
app.listen(port,'0.0.0.0',()=>console.log('Home Manager listening on '+port));
