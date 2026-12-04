import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMaintenanceRouter } from './maintenance.js';
import { createAttachmentStorage } from './attachment-storage.js';
import { createSetupRouter } from './auth/setup.js';
import { createAuthRouter, requireAuth } from './auth/routes.js';
import { createHouseholdRouter } from './auth/households.js';
import { createShoppingRouter } from './shopping.js';
import { createCalendarRouter } from './calendar.js';
import { createContactsRouter } from './contacts.js';
import { createHowtoRouter } from './howtos.js';
import { createAnnouncementsRouter } from './announcements.js';
import { createAnnouncementAttachmentRouter } from './announcement-attachments.js';
export function createApp(pool, { serverless = false } = {}) {
const app = express();
// Validate the public origin at startup, before accepting traffic.
const publicUrl = process.env.APP_PUBLIC_URL ? new URL(process.env.APP_PUBLIC_URL) : null;
if (publicUrl && (!['https:','http:'].includes(publicUrl.protocol) || publicUrl.username || publicUrl.password || publicUrl.pathname !== '/' || publicUrl.search || publicUrl.hash || (process.env.NODE_ENV === 'production' && publicUrl.protocol !== 'https:' && !['localhost','127.0.0.1','[::1]'].includes(publicUrl.hostname)))) throw new Error('Invalid APP_PUBLIC_URL: configure an HTTPS origin without a path');
app.disable('x-powered-by');
app.use((_req,res,next)=>{
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options','DENY');
  res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy',"default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'");
  if(publicUrl?.protocol === 'https:') res.setHeader('Strict-Transport-Security','max-age=31536000');
  if(_req.path.startsWith('/api/')) res.setHeader('Cache-Control','no-store');
  next();
});
app.use(express.json({limit:'16kb'}));
if(serverless)app.use('/api/maintenance', createMaintenanceRouter(pool));
app.use('/api/setup', createSetupRouter(pool));
app.use('/api/auth', createAuthRouter(pool));
app.use('/api/households', createHouseholdRouter(pool, requireAuth));
app.use('/api/contacts', createContactsRouter(pool, requireAuth));
app.use('/api/howtos', createHowtoRouter(pool, requireAuth, createAttachmentStorage('howtos', { privateBlob:serverless })));
app.use('/api/shopping', createShoppingRouter(pool, requireAuth, { serverless }));
app.use('/api/calendar', createCalendarRouter(pool, requireAuth));
app.use('/api/announcements', createAnnouncementAttachmentRouter(pool, requireAuth, createAttachmentStorage('announcements', { privateBlob:serverless })));
app.use('/api/announcements', createAnnouncementsRouter(pool, requireAuth));
app.get('/api/health',async(_req,res)=>{try{await pool.query('SELECT 1');res.json({status:'ok'})}catch(err){console.error('Database health check failed:',err.code||err.message);res.status(503).json({status:'unavailable'})}});
app.use('/api',requireAuth(pool));
app.use('/api',(_req,res)=>res.status(404).json({error:'Not found'}));
if(!serverless){
const dist=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../dist');
app.use(express.static(dist));
app.get('*',(_req,res)=>res.sendFile(path.join(dist,'index.html')));
}
app.use((err,_req,res,next)=>{
 if(res.headersSent)return next(err);
 const status=err.status===413?413:err.status===400?400:500;
 if(status===500)console.error('Request failed:',err.code??err.name);
 res.status(status).json({error:status===413?'Attachment is too large':status===400?'Invalid request':'Request could not be completed'});
});
return app;
}
