import { Router } from 'express';
import { hashPassword, normalizeEmail, validNewPassword } from './security.js';

export function createHouseholdRouter(pool, requireAuth) {
 const router=Router();
 router.use(requireAuth(pool));
 router.param('householdId',async(req,res,next,id)=>{
   try {
     if(!/^[1-9][0-9]*$/.test(id))return res.status(400).json({error:'Invalid household'});
     const [rows]=await pool.execute('SELECT role FROM household_memberships WHERE household_id=? AND user_id=?',[id,req.user.id]);
     if(!rows.length)return res.status(404).json({error:'Household not found'});
     req.householdRole=rows[0].role;
     next();
   }catch(e){next(e)}
 });
 router.get('/:householdId/members',async(req,res,next)=>{
   try{
     const [rows]=await pool.execute('SELECT u.id,u.email,u.display_name,u.is_active,u.mobile_phone,u.home_office_phone,DATE_FORMAT(u.date_of_birth,\'%Y-%m-%d\') AS date_of_birth,m.role,m.id AS membership_id FROM household_memberships m JOIN users u ON u.id=m.user_id WHERE m.household_id=? ORDER BY m.role ASC,u.display_name ASC',[req.params.householdId]);
     res.setHeader('Cache-Control','no-store');
     res.json({members:rows,role:req.householdRole});
   }catch(e){next(e)}
 });
 router.post('/:householdId/members',async(req,res,next)=>{
   if(req.householdRole!=='admin')return res.status(403).json({error:'Administrator access required'});
   const email=normalizeEmail(req.body?.email),name=String(req.body?.display_name??'').trim(),password=req.body?.password,role=req.body?.role;
   if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254||!name||name.length>120||typeof password!=='string'||!validNewPassword(password)||!['admin','member'].includes(role))return res.status(400).json({error:'Invalid account details'});
   const conn=await pool.getConnection();
   try{
     await conn.beginTransaction();
     const [existing]=await conn.execute('SELECT id FROM users WHERE email=? FOR UPDATE',[email]);
     if(existing.length){await conn.rollback();return res.status(409).json({error:'An account with this email already exists'})}
     const hash=await hashPassword(password);
     const [created]=await conn.execute('INSERT INTO users(email,display_name,password_hash) VALUES(?,?,?)',[email,name,hash]);
     await conn.execute('INSERT INTO household_memberships(household_id,user_id,role) VALUES(?,?,?)',[req.params.householdId,created.insertId,role]);
     await conn.commit();
     res.status(201).json({id:created.insertId,email,display_name:name,role});
   }catch(e){await conn.rollback();if(e.code==='ER_DUP_ENTRY')return res.status(409).json({error:'An account with this email already exists'});next(e)}
   finally{conn.release()}
 });

 router.put('/:householdId/members/:userId/contact',async(req,res,next)=>{
   if(req.householdRole!=='admin')return res.status(403).json({error:'Administrator access required'});
   if(!/^[1-9][0-9]*$/.test(req.params.userId))return res.status(400).json({error:'Invalid member'});
   const mobile=typeof req.body?.mobile_phone==='string'?req.body.mobile_phone.trim():'';
   const home=typeof req.body?.home_office_phone==='string'?req.body.home_office_phone.trim():'';
   const dob=req.body?.date_of_birth===null||req.body?.date_of_birth===''?null:req.body?.date_of_birth;
   if(dob!==null&&(typeof dob!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(dob)||!Number.isFinite(Date.parse(dob))||new Date(dob).toISOString().slice(0,10)!==dob||dob>new Date().toISOString().slice(0,10)))return res.status(400).json({error:'Invalid date of birth'});
   if((mobile&&!/^[+0-9().\s-]{1,40}$/.test(mobile))||(home&&!/^[+0-9().\s-]{1,40}$/.test(home)))return res.status(400).json({error:'Invalid phone number'});
   try{
     const [result]=await pool.execute('UPDATE users u JOIN household_memberships m ON m.user_id=u.id SET u.mobile_phone=?,u.home_office_phone=?,u.date_of_birth=? WHERE m.household_id=? AND u.id=?',[mobile||null,home||null,dob,req.params.householdId,req.params.userId]);
     if(!result.affectedRows)return res.status(404).json({error:'Member not found'});
     res.json({mobile_phone:mobile||null,home_office_phone:home||null,date_of_birth:dob});
   }catch(e){next(e)}
 });
 router.post('/:householdId/members/:userId/reset-password',async(req,res,next)=>{
   if(req.householdRole!=='admin')return res.status(403).json({error:'Administrator access required'});
   const target=req.params.userId,password=req.body?.new_password;
   if(!/^[1-9][0-9]*$/.test(target)||typeof password!=='string'||!validNewPassword(password))return res.status(400).json({error:'Invalid password reset request'});
   const hash=await hashPassword(password);
   const conn=await pool.getConnection();
   try{
     await conn.beginTransaction();
     const [members]=await conn.execute('SELECT user_id FROM household_memberships WHERE household_id=? AND user_id=? FOR UPDATE',[req.params.householdId,target]);
     if(!members.length){await conn.rollback();return res.status(404).json({error:'Member not found'})}
     await conn.execute('UPDATE users SET password_hash=? WHERE id=?',[hash,target]);
     await conn.execute('UPDATE auth_sessions SET revoked_at=UTC_TIMESTAMP() WHERE user_id=? AND revoked_at IS NULL',[target]);
     await conn.commit();
     res.setHeader('Cache-Control','no-store');
     res.json({message:'Password reset. Existing sessions have been revoked.'});
   }catch(e){await conn.rollback();next(e)}finally{conn.release()}
 });
 return router;
}
