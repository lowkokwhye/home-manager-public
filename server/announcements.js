import {Router} from 'express';
import {limitHouseholdWrites} from './write-limits.js';
const validId=value=>/^[1-9][0-9]*$/.test(String(value));
const validText=(value,max)=>typeof value==='string'&&value.trim().length>0&&[...value].length<=max;
const reactions=new Set(['like','love','haha','wow','sad','angry']);
export function createAnnouncementsRouter(pool,requireAuth){
 const router=Router();
 const limitWrite=limitHouseholdWrites(pool,'announcement-comments');router.use(requireAuth(pool));
 router.param('householdId',async(req,res,next,id)=>{
  try{
   if(!validId(id))return res.status(400).json({error:'Invalid household'});
   const [rows]=await pool.execute('SELECT role FROM household_memberships WHERE household_id=? AND user_id=?',[id,req.user.id]);
   if(!rows.length)return res.status(404).json({error:'Household not found'});
   req.householdRole=rows[0].role;next();
  }catch(error){next(error)}
 });
 const admin=(req,res,next)=>req.householdRole==='admin'?next():res.status(403).json({error:'Administrator required'});
 router.get('/:householdId',async(req,res,next)=>{
  try{
   const [rows]=await pool.execute('SELECT a.id,a.subject,a.content,a.author_id,u.display_name AS author_name,a.created_at,a.updated_at,a.pinned_at FROM announcements a JOIN users u ON u.id=a.author_id WHERE a.household_id=? AND a.deleted_at IS NULL AND a.expires_at>UTC_TIMESTAMP() ORDER BY a.pinned_at IS NULL,a.pinned_at DESC,a.created_at DESC LIMIT 100',[req.params.householdId]);
   res.set('Cache-Control','no-store');res.json({announcements:rows});
  }catch(error){next(error)}
 });
 router.post('/:householdId',admin,async(req,res,next)=>{
  try{
   const {subject,content}=req.body||{};
   if(!validText(subject,120)||!validText(content,5000))return res.status(400).json({error:'Invalid subject or content'});
   const [result]=await pool.execute('INSERT INTO announcements(household_id,author_id,subject,content,expires_at) VALUES(?,?,?,?,DATE_ADD(UTC_TIMESTAMP(), INTERVAL 12 MONTH))',[req.params.householdId,req.user.id,subject.trim(),content.trim()]);
   res.status(201).json({id:result.insertId});
  }catch(error){next(error)}
 });
 router.param('announcementId',async(req,res,next,id)=>{
  try{
   if(!validId(id))return res.status(400).json({error:'Invalid announcement'});
   const restoring=req.path.endsWith('/restore');
   const [rows]=await pool.execute('SELECT author_id FROM announcements WHERE id=? AND household_id=? AND expires_at>UTC_TIMESTAMP()'+(restoring?'':' AND deleted_at IS NULL'),[id,req.params.householdId]);
   if(!rows.length)return res.status(404).json({error:'Announcement not found'});
   req.announcementAuthor=Number(rows[0].author_id);next();
  }catch(error){next(error)}
 });
 router.patch('/:householdId/:announcementId',admin,async(req,res,next)=>{
  try{
   if(req.announcementAuthor!==req.user.id)return res.status(403).json({error:'Only the author can edit'});
   const {subject,content}=req.body||{};
   if(!validText(subject,120)||!validText(content,5000))return res.status(400).json({error:'Invalid subject or content'});
   await pool.execute('UPDATE announcements SET subject=?,content=? WHERE id=? AND household_id=?',[subject.trim(),content.trim(),req.params.announcementId,req.params.householdId]);
   res.json({ok:true});
  }catch(error){next(error)}
 });
 router.delete('/:householdId/:announcementId',admin,async(req,res,next)=>{
  try{
   await pool.execute('UPDATE announcements SET deleted_at=UTC_TIMESTAMP(),pinned_at=NULL WHERE id=? AND household_id=?',[req.params.announcementId,req.params.householdId]);
   res.status(204).end();
  }catch(error){next(error)}
 });
 router.get('/:householdId/:announcementId/reactions',async(req,res,next)=>{
  try{
   const [rows]=await pool.execute('SELECT reaction,COUNT(*) AS total FROM announcement_reactions WHERE announcement_id=? GROUP BY reaction',[req.params.announcementId]);
   const [mine]=await pool.execute('SELECT reaction FROM announcement_reactions WHERE announcement_id=? AND user_id=?',[req.params.announcementId,req.user.id]);
   res.set('Cache-Control','no-store');
   res.json({counts:Object.fromEntries(rows.map(r=>[r.reaction,Number(r.total)])),mine:mine[0]?.reaction||null});
  }catch(error){next(error)}
 });
 router.put('/:householdId/:announcementId/reaction',async(req,res,next)=>{
  try{
   if(!reactions.has(req.body?.reaction))return res.status(400).json({error:'Invalid reaction'});
   await pool.execute('INSERT INTO announcement_reactions(announcement_id,user_id,reaction) VALUES(?,?,?) ON DUPLICATE KEY UPDATE reaction=VALUES(reaction)',[req.params.announcementId,req.user.id,req.body.reaction]);
   res.json({ok:true});
  }catch(error){next(error)}
 });
 router.delete('/:householdId/:announcementId/reaction',async(req,res,next)=>{
  try{
   await pool.execute('DELETE FROM announcement_reactions WHERE announcement_id=? AND user_id=?',[req.params.announcementId,req.user.id]);
   res.status(204).end();
  }catch(error){next(error)}
 });
 router.get('/:householdId/recently-deleted',admin,async(req,res,next)=>{
  try{
   const [rows]=await pool.execute('SELECT id,subject,deleted_at FROM announcements WHERE household_id=? AND deleted_at>UTC_TIMESTAMP()-INTERVAL 30 DAY AND expires_at>UTC_TIMESTAMP() ORDER BY deleted_at DESC',[req.params.householdId]);
   res.json({announcements:rows});
  }catch(error){next(error)}
 });
 router.post('/:householdId/:announcementId/restore',admin,async(req,res,next)=>{
  try{
   const [r]=await pool.execute('UPDATE announcements SET deleted_at=NULL WHERE id=? AND household_id=? AND deleted_at>UTC_TIMESTAMP()-INTERVAL 30 DAY AND expires_at>UTC_TIMESTAMP()',[req.params.announcementId,req.params.householdId]);
   if(!r.affectedRows)return res.status(404).json({error:'Not recoverable'});
   res.json({ok:true});
  }catch(error){next(error)}
 });
 router.post('/:householdId/:announcementId/pin',admin,async(req,res,next)=>{
  const conn=await pool.getConnection();
  try{
   await conn.beginTransaction();
   await conn.execute('SELECT id FROM households WHERE id=? FOR UPDATE',[req.params.householdId]);
   const [count]=await conn.execute('SELECT COUNT(*) AS total FROM announcements WHERE household_id=? AND pinned_at IS NOT NULL AND deleted_at IS NULL AND expires_at>UTC_TIMESTAMP()',[req.params.householdId]);
   const [current]=await conn.execute('SELECT pinned_at FROM announcements WHERE id=? AND household_id=?',[req.params.announcementId,req.params.householdId]);
   if(!current[0].pinned_at&&count[0].total>=3){await conn.rollback();return res.status(409).json({error:'Maximum three pinned announcements'})}
   await conn.execute('UPDATE announcements SET pinned_at=UTC_TIMESTAMP() WHERE id=?',[req.params.announcementId]);
   await conn.commit();res.json({ok:true});
  }catch(error){await conn.rollback();next(error)}finally{conn.release()}
 });
 router.delete('/:householdId/:announcementId/pin',admin,async(req,res,next)=>{
  try{await pool.execute('UPDATE announcements SET pinned_at=NULL WHERE id=?',[req.params.announcementId]);res.json({ok:true})}catch(error){next(error)}
 });
 router.get('/:householdId/:announcementId/comments',async(req,res,next)=>{
  try{
   const [rows]=await pool.execute('SELECT c.id,c.author_id,u.display_name AS author_name,c.content,c.created_at,c.updated_at FROM announcement_comments c JOIN users u ON u.id=c.author_id WHERE c.announcement_id=? ORDER BY c.created_at,c.id LIMIT 1000',[req.params.announcementId]);
   res.json({comments:rows});
  }catch(error){next(error)}
 });
 router.post('/:householdId/:announcementId/comments',limitWrite,async(req,res,next)=>{
  try{
   if(!validText(req.body?.content,1000))return res.status(400).json({error:'Invalid comment'});
   const [r]=await pool.execute('INSERT INTO announcement_comments(announcement_id,author_id,content) VALUES(?,?,?)',[req.params.announcementId,req.user.id,req.body.content.trim()]);
   res.status(201).json({id:r.insertId});
  }catch(error){next(error)}
 });
 router.param('commentId',async(req,res,next,id)=>{
  try{
   if(!validId(id))return res.status(400).json({error:'Invalid comment'});
   const [rows]=await pool.execute('SELECT c.author_id FROM announcement_comments c WHERE c.id=? AND c.announcement_id=?',[id,req.params.announcementId]);
   if(!rows.length)return res.status(404).json({error:'Comment not found'});
   if(Number(rows[0].author_id)!==req.user.id&&(req.method!=='DELETE'||req.householdRole!=='admin'))return res.status(403).json({error:'Not allowed'});
   next();
  }catch(error){next(error)}
 });
 router.patch('/:householdId/:announcementId/comments/:commentId',limitWrite,async(req,res,next)=>{
  try{
   if(!validText(req.body?.content,1000))return res.status(400).json({error:'Invalid comment'});
   await pool.execute('UPDATE announcement_comments SET content=? WHERE id=?',[req.body.content.trim(),req.params.commentId]);
   res.json({ok:true});
  }catch(error){next(error)}
 });
 router.delete('/:householdId/:announcementId/comments/:commentId',limitWrite,async(req,res,next)=>{
  try{await pool.execute('DELETE FROM announcement_comments WHERE id=?',[req.params.commentId]);res.status(204).end()}catch(error){next(error)}
 });
 return router;
}
