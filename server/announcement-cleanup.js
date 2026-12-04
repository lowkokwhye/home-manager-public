import {createAttachmentStorage} from './attachment-storage.js';

// Expired announcements always take precedence over the 30-day recovery window.
// Database foreign keys cascade to comments, reactions and attachment metadata.
export async function purgeAnnouncements(pool){
 let purged=0;
 for(let batch=0;batch<20;batch++){
  const conn=await pool.getConnection();
  let ids=[];
  try{
   await conn.beginTransaction();
   const [rows]=await conn.execute('SELECT id FROM announcements WHERE expires_at<=UTC_TIMESTAMP() OR (deleted_at IS NOT NULL AND deleted_at<=UTC_TIMESTAMP()-INTERVAL 30 DAY) ORDER BY id LIMIT 100 FOR UPDATE');
   ids=rows.map(row=>row.id);
   if(ids.length){
    const marks=ids.map(()=>'?').join(',');
    await conn.query('DELETE FROM announcements WHERE id IN ('+marks+')',ids);
   }
   await conn.commit();
  }catch(error){await conn.rollback();throw error}finally{conn.release()}
  purged+=ids.length;
  if(ids.length<100)break;
 }
 return purged;
}

// Files are deleted after their metadata disappears. If a crash interrupts
// cleanup, the next sweep retries. Only UUID filenames within the upload root
// are eligible; no user-provided paths are ever used.
export async function sweepOrphanFiles(pool,kind,storage=createAttachmentStorage(kind)){
 const table=kind==='announcements'?'announcement_attachments':kind==='howtos'?'howto_attachments':null;
 if(!table)throw new Error('Invalid attachment type');
 let removed=0;
 for await(const name of storage.olderThan(Date.now()-60*60*1000)){
  const [rows]=await pool.execute('SELECT 1 FROM '+table+' WHERE storage_key=? LIMIT 1',[name]);
  if(rows.length)continue;
  try{await storage.delete(name);removed++}catch(error){if(error.code!=='ENOENT')throw error}
 }
 return removed;
}
export const sweepOrphanAnnouncementFiles=(pool)=>sweepOrphanFiles(pool,'announcements');
export function startAnnouncementCleanup(pool){
 let running=false;
 const tick=async()=>{
  if(running)return;
  running=true;
  try{
   const purged=await purgeAnnouncements(pool);
   const files=await sweepOrphanAnnouncementFiles(pool)+await sweepOrphanFiles(pool,'howtos');
   if(purged||files)console.info('Announcement cleanup completed',{purged,files});
  }catch(error){
   // Before migration 004 is applied the scheduler should not interrupt v0.4.
   if(error.code!=='ER_NO_SUCH_TABLE')console.error('Announcement cleanup failed',error.code||error.message);
  }finally{running=false}
 };
 const timer=setInterval(tick,24*60*60*1000);
 timer.unref?.();
 setTimeout(tick,30_000).unref?.();
 return ()=>clearInterval(timer);
}
