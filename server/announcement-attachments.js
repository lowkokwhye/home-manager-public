import {Router,raw} from 'express';
import {fileTypeFromBuffer} from 'file-type';
import AdmZip from 'adm-zip';
import sharp from 'sharp';
import {randomUUID} from 'node:crypto';
import {createAttachmentStorage,MAX_LOCAL_ATTACHMENT} from './attachment-storage.js';

const MAX_FILE=MAX_LOCAL_ATTACHMENT, MAX_TOTAL=30*1024*1024;
const TYPES=new Map([
 ['pdf','application/pdf'],['txt','text/plain'],
 ['docx','application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
 ['xlsx','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
 ['pptx','application/vnd.openxmlformats-officedocument.presentationml.presentation'],
 ['jpg','image/jpeg'],['jpeg','image/jpeg'],['png','image/png'],
 ['webp','image/webp'],['gif','image/gif']
]);
const OFFICE={docx:'word/document.xml',xlsx:'xl/workbook.xml',pptx:'ppt/presentation.xml'};
const imageExtensions=new Set(['jpg','jpeg','png','webp','gif']);
export function validateAttachment(name,bytes){
 if(!Buffer.isBuffer(bytes)||bytes.length<1||bytes.length>MAX_FILE)throw Error('Invalid file size');
 if(typeof name!=='string'||name.length>255||name.includes('/')||name.includes('\\')||/[\x00-\x1f\x7f]/.test(name))throw Error('Invalid filename');
 const ext=name.split('.').pop()?.toLowerCase();
 if(!TYPES.has(ext))throw Error('Unsupported file type');
 return ext;
}
export async function sanitizeImage(ext,bytes){
 if(ext==='gif'){
  try{
   const meta=await sharp(bytes,{failOn:'error',limitInputPixels:40_000_000,animated:true}).metadata();
   if(meta.format!=='gif'||!meta.width||!meta.height)throw Error('Invalid image data');
   return bytes; // Validate decoding while retaining original animation.
  }catch{throw Error('Invalid image data')}
 }
 try{
  const img=sharp(bytes,{failOn:'error',limitInputPixels:40_000_000,animated:false});
  const meta=await img.metadata();
  if(!meta.width||!meta.height||meta.pages>1)throw Error('Invalid image dimensions');
  const output=ext==='jpg'||ext==='jpeg'?img.jpeg({quality:90}):
   ext==='png'?img.png():img.webp({quality:90});
  const sanitized=await output.toBuffer(); // Sharp drops EXIF/XMP/ICC metadata by default.
  if(sanitized.length>MAX_FILE)throw Error('Image exceeds size limit after processing');
  return sanitized;
 }catch(error){
  if(error.message?.startsWith('Image ')||error.message?.startsWith('Invalid image'))throw error;
  throw Error('Invalid image data');
 }
}
export async function verifyFile(ext,bytes){
 if(ext==='txt'){
  if(bytes.includes(0)||new TextDecoder('utf-8',{fatal:true}).decode(bytes).includes('\u0000'))throw Error('Invalid text file');
  return;
 }
 const detected=await fileTypeFromBuffer(bytes);
 if(ext==='pdf'&&detected?.mime==='application/pdf'&&bytes.subarray(0,5).toString()==='%PDF-')return;
 if(imageExtensions.has(ext)){
  const expected=TYPES.get(ext);
  if(detected?.mime!==expected)throw Error('Image contents do not match extension');
  return;
 }
 if(OFFICE[ext]){
  if(detected?.mime!=='application/zip'&&detected?.ext!==ext)throw Error('Invalid Office document');
  let zip;
  try{zip=new AdmZip(bytes)}catch{throw Error('Invalid Office archive')}
  const entries=zip.getEntries();
  if(entries.length>2000||entries.reduce((n,e)=>n+e.header.size,0)>100*1024*1024)throw Error('Office archive exceeds safety limits');
  const names=new Set(entries.map(e=>e.entryName));
  if(!names.has('[Content_Types].xml')||!names.has(OFFICE[ext]))throw Error('Invalid Office document structure');
  if(entries.some(e=>/\.(?:exe|dll|js|vbs|bat|cmd)$/i.test(e.entryName)||e.entryName.includes('..')||e.entryName.startsWith('/')||/vbaProject\.bin$/i.test(e.entryName)))throw Error('Unsafe Office document');
  return;
 }
 throw Error('Unsupported or mismatched file');
}
export function createAnnouncementAttachmentRouter(pool,requireAuth,storage=createAttachmentStorage('announcements')){
 const router=Router();router.use(requireAuth(pool));
 async function access(req,res,next){
  try{
   const {householdId,announcementId}=req.params;
   if(!/^[1-9]\d*$/.test(householdId)||!/^[1-9]\d*$/.test(announcementId))return res.status(400).json({error:'Invalid identifier'});
   const [rows]=await pool.execute('SELECT a.id,a.author_id,m.role FROM announcements a JOIN household_memberships m ON m.household_id=a.household_id AND m.user_id=? WHERE a.id=? AND a.household_id=? AND a.deleted_at IS NULL AND a.expires_at>UTC_TIMESTAMP()',[req.user.id,announcementId,householdId]);
   if(!rows.length)return res.status(404).json({error:'Announcement not found'});
   req.attachmentAccess=rows[0];next();
  }catch(e){next(e)}
 }
 router.get('/:householdId/:announcementId/attachments',access,async(req,res,next)=>{
  try{
   const [rows]=await pool.execute('SELECT id,original_name,mime_type,byte_size,is_image FROM announcement_attachments WHERE announcement_id=? ORDER BY id',[req.params.announcementId]);
   res.json({attachments:rows});
  }catch(e){next(e)}
 });
 router.post('/:householdId/:announcementId/attachments',access,raw({type:'application/octet-stream',limit:storage.maxFile}),async(req,res,next)=>{
  let key;
  try{
   if(req.attachmentAccess.role!=='admin'||Number(req.attachmentAccess.author_id)!==req.user.id)return res.status(403).json({error:'Only the announcement author can upload'});
   let name;
   try{name=decodeURIComponent(req.get('x-file-name')||'')}catch{return res.status(400).json({error:'Invalid filename'})}
   const ext=validateAttachment(name,req.body);
   await verifyFile(ext,req.body);
   const storedBytes=imageExtensions.has(ext)?await sanitizeImage(ext,req.body):req.body;
   if(storedBytes.length>storage.maxFile)return res.status(413).json({error:'Attachment exceeds the size limit for this deployment'});
   const conn=await pool.getConnection();
   try{
    await conn.beginTransaction();
    const [lock]=await conn.execute('SELECT id FROM announcements WHERE id=? AND household_id=? AND deleted_at IS NULL AND expires_at>UTC_TIMESTAMP() FOR UPDATE',[req.params.announcementId,req.params.householdId]);
    if(!lock.length){await conn.rollback();return res.status(404).json({error:'Announcement not found'})}
    const [stats]=await conn.execute('SELECT COUNT(*) AS count,COALESCE(SUM(byte_size),0) AS total FROM announcement_attachments WHERE announcement_id=?',[req.params.announcementId]);
    if(stats[0].count>=5||Number(stats[0].total)+storedBytes.length>MAX_TOTAL){await conn.rollback();return res.status(409).json({error:'Five attachments or 30 MB total limit exceeded'})}
    key=randomUUID();
    await storage.write(key,storedBytes);
    const [insert]=await conn.execute('INSERT INTO announcement_attachments(announcement_id,storage_key,original_name,mime_type,byte_size,is_image) VALUES(?,?,?,?,?,?)',[req.params.announcementId,key,name,TYPES.get(ext),storedBytes.length,imageExtensions.has(ext)?1:0]);
    await conn.commit();
    res.status(201).json({id:insert.insertId});
   }catch(e){await conn.rollback();if(key)await storage.delete(key).catch(()=>{});throw e}finally{conn.release()}
  }catch(e){if(e.message?.startsWith('Invalid')||e.message?.startsWith('Unsupported')||e.message?.startsWith('Unsafe')||e.message?.startsWith('Office')||e.message?.startsWith('Image'))return res.status(400).json({error:e.message});next(e)}
 });
 router.get('/:householdId/:announcementId/attachments/:attachmentId',access,async(req,res,next)=>{
  try{
   if(!/^[1-9]\d*$/.test(req.params.attachmentId))return res.status(400).json({error:'Invalid attachment'});
   const [rows]=await pool.execute('SELECT storage_key,original_name,mime_type,is_image FROM announcement_attachments WHERE id=? AND announcement_id=?',[req.params.attachmentId,req.params.announcementId]);
   if(!rows.length)return res.status(404).json({error:'Attachment not found'});
   const item=rows[0];
   const bytes=await storage.read(item.storage_key);
   res.set('Cache-Control','private, no-store');
   res.set('X-Content-Type-Options','nosniff');
   res.set('Content-Security-Policy',"default-src 'none'; sandbox");
   res.set('Content-Type',item.mime_type);
   res.set('Content-Disposition',(item.is_image?'inline':'attachment')+"; filename*=UTF-8''"+encodeURIComponent(item.original_name));
   res.send(bytes);
  }catch(e){if(e.code==='ENOENT')return res.status(404).json({error:'File not found'});next(e)}
 });
 router.delete('/:householdId/:announcementId/attachments/:attachmentId',access,async(req,res,next)=>{
  try{
   if(req.attachmentAccess.role!=='admin'||Number(req.attachmentAccess.author_id)!==req.user.id)return res.status(403).json({error:'Only the announcement author can remove attachments'});
   if(!/^[1-9]\d*$/.test(req.params.attachmentId))return res.status(400).json({error:'Invalid attachment'});
   const [rows]=await pool.execute('SELECT storage_key FROM announcement_attachments WHERE id=? AND announcement_id=?',[req.params.attachmentId,req.params.announcementId]);
   if(!rows.length)return res.status(404).json({error:'Attachment not found'});
   await pool.execute('DELETE FROM announcement_attachments WHERE id=? AND announcement_id=?',[req.params.attachmentId,req.params.announcementId]);
   await storage.delete(rows[0].storage_key).catch(()=>{});
   res.status(204).end();
  }catch(e){next(e)}
 });
 return router;
}
