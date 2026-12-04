import {Router} from 'express';
import {limitHouseholdWrites} from './write-limits.js';

const cleanName=v=>typeof v==='string'?v.trim().replace(/\s+/g,' '):'';
const validId=v=>/^[1-9][0-9]*$/.test(String(v));
const validQty=v=>typeof v==='string'&&v.trim().length>0&&v.trim().length<=80;
const validNotes=v=>v==null||(typeof v==='string'&&v.length<=500);
const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Singapore',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const streams=new Map();
function announce(householdId){const clients=streams.get(String(householdId));if(!clients)return;for(const res of clients){try{res.write('event: changed\ndata: {}\n\n')}catch{clients.delete(res)}}}

export function createShoppingRouter(pool,requireAuth,{serverless=false}={}){
 const router=Router();
 const limitWrite=limitHouseholdWrites(pool,'shopping');
 router.use(requireAuth(pool));
 router.param('householdId',async(req,res,next,id)=>{
  try{
   if(!validId(id))return res.status(400).json({error:'Invalid household'});
   const [rows]=await pool.execute('SELECT role FROM household_memberships WHERE household_id=? AND user_id=?',[id,req.user.id]);
   if(!rows.length)return res.status(404).json({error:'Household not found'});
   next();
  }catch(e){next(e)}
 });
 router.get('/:householdId/items',async(req,res,next)=>{
  try{
   const [rows]=await pool.execute('SELECT l.id,l.catalog_id,c.item_name,l.quantity,l.notes,l.is_bought,l.bought_on,IF(l.is_bought=1,l.previous_purchased_on,c.last_purchased_on) AS last_purchased_on FROM shopping_list_items l JOIN shopping_catalog c ON c.id=l.catalog_id AND c.household_id=l.household_id WHERE l.household_id=? ORDER BY l.is_bought ASC,l.created_at ASC,l.id ASC',[req.params.householdId]);
   res.setHeader('Cache-Control','no-store');res.json({items:rows});
  }catch(e){next(e)}
 });
 router.get('/:householdId/catalog',async(req,res,next)=>{
  try{
   const search=cleanName(req.query.q||'').toLowerCase();
   if(search.length>160)return res.status(400).json({error:'Search too long'});
   const common=req.query.common==='1';
   const [rows]=await pool.execute('SELECT id,item_name,last_purchased_on,is_common,default_quantity FROM shopping_catalog WHERE household_id=? AND (?=0 OR is_common=1) AND (?=\'\' OR normalized_name LIKE ?) ORDER BY is_common DESC,item_name ASC LIMIT 100',[req.params.householdId,common?1:0,search,'%'+search.replace(/[\\%_]/g,'\\$&')+'%']);
   res.setHeader('Cache-Control','no-store');res.json({items:rows});
  }catch(e){next(e)}
 });
 router.post('/:householdId/items',limitWrite,async(req,res,next)=>{
  const name=cleanName(req.body?.item_name),quantity=req.body?.quantity??'1',notes=req.body?.notes??null;
  if(!name||name.length>160||!validQty(quantity)||!validNotes(notes))return res.status(400).json({error:'Invalid item'});
  const id=req.params.householdId,conn=await pool.getConnection();
  try{
   await conn.beginTransaction();
   const normalized=name.toLocaleLowerCase('en');
   await conn.execute('INSERT INTO shopping_catalog(household_id,item_name,normalized_name) VALUES(?,?,?) ON DUPLICATE KEY UPDATE id=LAST_INSERT_ID(id)',[id,name,normalized]);
   const [[catalog]]=await conn.execute('SELECT id FROM shopping_catalog WHERE household_id=? AND normalized_name=?',[id,normalized]);
   const [existing]=await conn.execute('SELECT id,quantity FROM shopping_list_items WHERE household_id=? AND catalog_id=? FOR UPDATE',[id,catalog.id]);
   if(existing.length){await conn.rollback();return res.status(409).json({error:'Item already on the list',existing_id:existing[0].id,existing_quantity:existing[0].quantity})}
   const [result]=await conn.execute('INSERT INTO shopping_list_items(household_id,catalog_id,quantity,notes) VALUES(?,?,?,?)',[id,catalog.id,quantity.trim(),notes]);
   await conn.commit();announce(id);res.status(201).json({id:result.insertId});
  }catch(e){await conn.rollback();if(e.code==='ER_DUP_ENTRY')return res.status(409).json({error:'Item already on the list'});next(e)}finally{conn.release()}
 });
 router.patch('/:householdId/items/:itemId',limitWrite,async(req,res,next)=>{
  if(!validId(req.params.itemId))return res.status(400).json({error:'Invalid item'});
  const {quantity,notes,is_bought}=req.body||{};
  if(quantity===undefined&&notes===undefined&&is_bought===undefined)return res.status(400).json({error:'No changes provided'});
  if((quantity!==undefined&&!validQty(quantity))||(notes!==undefined&&!validNotes(notes))||(is_bought!==undefined&&typeof is_bought!=='boolean'))return res.status(400).json({error:'Invalid changes'});
  const id=req.params.householdId,conn=await pool.getConnection();
  try{
   await conn.beginTransaction();
   const [rows]=await conn.execute('SELECT l.id,l.catalog_id,l.is_bought,l.previous_purchased_on,c.last_purchased_on FROM shopping_list_items l JOIN shopping_catalog c ON c.id=l.catalog_id WHERE l.household_id=? AND l.id=? FOR UPDATE',[id,req.params.itemId]);
   if(!rows.length){await conn.rollback();return res.status(404).json({error:'Item not found'})}
   const item=rows[0];
   if(is_bought!==undefined&&Number(item.is_bought)!==Number(is_bought)){
    if(is_bought){
     const date=today();
     await conn.execute('UPDATE shopping_list_items SET is_bought=1,bought_on=?,previous_purchased_on=? WHERE id=? AND household_id=?',[date,item.last_purchased_on,item.id,id]);
     await conn.execute('UPDATE shopping_catalog SET last_purchased_on=? WHERE id=? AND household_id=?',[date,item.catalog_id,id]);
    }else{
     await conn.execute('UPDATE shopping_catalog SET last_purchased_on=? WHERE id=? AND household_id=?',[item.previous_purchased_on,item.catalog_id,id]);
     await conn.execute('UPDATE shopping_list_items SET is_bought=0,bought_on=NULL,previous_purchased_on=NULL WHERE id=? AND household_id=?',[item.id,id]);
    }
   }
   if(quantity!==undefined)await conn.execute('UPDATE shopping_list_items SET quantity=? WHERE id=? AND household_id=?',[quantity.trim(),item.id,id]);
   if(notes!==undefined)await conn.execute('UPDATE shopping_list_items SET notes=? WHERE id=? AND household_id=?',[notes,item.id,id]);
   await conn.commit();announce(id);res.json({ok:true});
  }catch(e){await conn.rollback();next(e)}finally{conn.release()}
 });
 router.delete('/:householdId/items/:itemId',limitWrite,async(req,res,next)=>{
  try{
   if(!validId(req.params.itemId))return res.status(400).json({error:'Invalid item'});
   const [r]=await pool.execute('DELETE FROM shopping_list_items WHERE id=? AND household_id=?',[req.params.itemId,req.params.householdId]);
   if(!r.affectedRows)return res.status(404).json({error:'Item not found'});
   announce(req.params.householdId);res.status(204).end();
  }catch(e){next(e)}
 });
 router.post('/:householdId/clear-bought',limitWrite,async(req,res,next)=>{
  try{const [r]=await pool.execute('DELETE FROM shopping_list_items WHERE household_id=? AND is_bought=1',[req.params.householdId]);announce(req.params.householdId);res.json({removed:r.affectedRows})}catch(e){next(e)}
 });
 router.post('/:householdId/common',limitWrite,async(req,res,next)=>{
  const name=cleanName(req.body?.item_name),quantity=req.body?.default_quantity??null;
  if(!name||name.length>160||(quantity!==null&&!validQty(quantity)))return res.status(400).json({error:'Invalid common item'});
  try{
   await pool.execute('INSERT INTO shopping_catalog(household_id,item_name,normalized_name,is_common,default_quantity) VALUES(?,?,?,1,?) ON DUPLICATE KEY UPDATE is_common=1,default_quantity=VALUES(default_quantity)',[req.params.householdId,name,name.toLocaleLowerCase('en'),quantity?.trim()??null]);
   announce(req.params.householdId);res.status(201).json({ok:true});
  }catch(e){next(e)}
 });
 router.patch('/:householdId/common/:catalogId',limitWrite,async(req,res,next)=>{
  if(!validId(req.params.catalogId))return res.status(400).json({error:'Invalid common item'});
  const name=req.body?.item_name===undefined?undefined:cleanName(req.body.item_name),quantity=req.body?.default_quantity;
  if((name!==undefined&&(!name||name.length>160))||(quantity!==undefined&&quantity!==null&&!validQty(quantity))||(name===undefined&&quantity===undefined))return res.status(400).json({error:'Invalid common item'});
  try{
   const updates=[],args=[];
   if(name!==undefined){updates.push('item_name=?','normalized_name=?');args.push(name,name.toLocaleLowerCase('en'))}
   if(quantity!==undefined){updates.push('default_quantity=?');args.push(quantity?.trim()??null)}
   const [r]=await pool.execute('UPDATE shopping_catalog SET '+updates.join(',')+' WHERE id=? AND household_id=? AND is_common=1',[...args,req.params.catalogId,req.params.householdId]);
   if(!r.affectedRows)return res.status(404).json({error:'Common item not found'});
   announce(req.params.householdId);res.json({ok:true});
  }catch(e){if(e.code==='ER_DUP_ENTRY')return res.status(409).json({error:'Item name already exists'});next(e)}
 });
 router.delete('/:householdId/common/:catalogId',limitWrite,async(req,res,next)=>{
  try{
   if(!validId(req.params.catalogId))return res.status(400).json({error:'Invalid common item'});
   const [r]=await pool.execute('UPDATE shopping_catalog SET is_common=0,default_quantity=NULL WHERE id=? AND household_id=? AND is_common=1',[req.params.catalogId,req.params.householdId]);
   if(!r.affectedRows)return res.status(404).json({error:'Common item not found'});
   announce(req.params.householdId);res.status(204).end();
  }catch(e){next(e)}
 });
 router.get('/:householdId/events',(req,res)=>{
  if(serverless)return res.status(501).json({error:'Use short polling on this deployment'});
  res.setHeader('Content-Type','text/event-stream');res.setHeader('Cache-Control','no-cache, no-transform');res.setHeader('X-Accel-Buffering','no');
  res.flushHeaders();res.write(': connected\n\n');
  const id=String(req.params.householdId);if(!streams.has(id))streams.set(id,new Set());streams.get(id).add(res);
  const ping=setInterval(()=>{try{res.write(': ping\n\n')}catch{}},25000);
  req.on('close',()=>{clearInterval(ping);streams.get(id)?.delete(res);if(!streams.get(id)?.size)streams.delete(id)});
 });
 return router;
}
