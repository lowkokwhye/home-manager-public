import { Router } from 'express';

const phonePattern=/^[+0-9().\-\s]{1,40}$/;
const emailPattern=/^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const validId=id=>/^[1-9][0-9]*$/.test(String(id));
function normalize(body){
  const name=typeof body?.name==='string'?body.name.trim():'';
  const relationship=typeof body?.relationship==='string'?body.relationship.trim():'';
  const mobile_phone=typeof body?.mobile_phone==='string'?body.mobile_phone.trim():null;
  const home_office_phone=typeof body?.home_office_phone==='string'?body.home_office_phone.trim():null;
  const email=typeof body?.email==='string'?body.email.trim().toLowerCase():null;
  if(!name||name.length>120||!relationship||relationship.length>120||
    (mobile_phone&& !phonePattern.test(mobile_phone))||
    (home_office_phone&& !phonePattern.test(home_office_phone))||
    (email&&(!emailPattern.test(email)||email.length>254)))return null;
  return {name,relationship,mobile_phone:mobile_phone||null,home_office_phone:home_office_phone||null,email:email||null};
}
export function createContactsRouter(pool,requireAuth){
 const router=Router();
 router.use(requireAuth(pool));
 router.param('householdId',async(req,res,next,id)=>{
   if(!validId(id))return res.status(400).json({error:'Invalid household'});
   try{
     const [rows]=await pool.execute('SELECT role FROM household_memberships WHERE household_id=? AND user_id=?',[id,req.user.id]);
     if(!rows.length)return res.status(404).json({error:'Household not found'});
     req.householdRole=rows[0].role;next();
   }catch(e){next(e)}
 });
 router.get('/:householdId',async(req,res,next)=>{
  try{
   const [members]=await pool.execute(
    "SELECT u.id,u.display_name AS name,u.email,u.mobile_phone,u.home_office_phone,m.role FROM household_memberships m JOIN users u ON u.id=m.user_id WHERE m.household_id=? AND u.is_active=1 ORDER BY u.display_name ASC,u.id ASC",[req.params.householdId]);
   const [contacts]=await pool.execute(
    'SELECT id,name,relationship,mobile_phone,home_office_phone,email FROM important_contacts WHERE household_id=? ORDER BY name ASC,id ASC',[req.params.householdId]);
   res.setHeader('Cache-Control','no-store');
   res.json({members:members.map(m=>({...m,relationship:'Household member'})),contacts,role:req.householdRole});
  }catch(e){next(e)}
 });
 router.post('/:householdId',async(req,res,next)=>{
  if(req.householdRole!=='admin')return res.status(403).json({error:'Administrator access required'});
  const c=normalize(req.body);if(!c)return res.status(400).json({error:'Invalid contact details'});
  try{
   const [r]=await pool.execute('INSERT INTO important_contacts(household_id,name,relationship,mobile_phone,home_office_phone,email) VALUES(?,?,?,?,?,?)',[req.params.householdId,c.name,c.relationship,c.mobile_phone,c.home_office_phone,c.email]);
   res.status(201).json({id:r.insertId,...c});
  }catch(e){next(e)}
 });
 router.put('/:householdId/:contactId',async(req,res,next)=>{
  if(req.householdRole!=='admin')return res.status(403).json({error:'Administrator access required'});
  if(!validId(req.params.contactId))return res.status(400).json({error:'Invalid contact'});
  const c=normalize(req.body);if(!c)return res.status(400).json({error:'Invalid contact details'});
  try{
   const [r]=await pool.execute('UPDATE important_contacts SET name=?,relationship=?,mobile_phone=?,home_office_phone=?,email=? WHERE id=? AND household_id=?',[c.name,c.relationship,c.mobile_phone,c.home_office_phone,c.email,req.params.contactId,req.params.householdId]);
   if(!r.affectedRows)return res.status(404).json({error:'Contact not found'});
   res.json({id:Number(req.params.contactId),...c});
  }catch(e){next(e)}
 });
 router.delete('/:householdId/:contactId',async(req,res,next)=>{
  if(req.householdRole!=='admin')return res.status(403).json({error:'Administrator access required'});
  if(!validId(req.params.contactId))return res.status(400).json({error:'Invalid contact'});
  try{
   const [r]=await pool.execute('DELETE FROM important_contacts WHERE id=? AND household_id=?',[req.params.contactId,req.params.householdId]);
   if(!r.affectedRows)return res.status(404).json({error:'Contact not found'});
   res.status(204).end();
  }catch(e){next(e)}
 });
 return router;
}
