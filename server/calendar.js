import {Router} from 'express';
import dns from 'node:dns/promises';
import net from 'node:net';
import https from 'node:https';
import ICAL from 'ical.js';

const validId=value=>/^[1-9][0-9]*$/.test(String(value));
const colors=/^#[0-9a-fA-F]{6}$/;
const windowBounds=()=>{
 const now=new Date(), start=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()-6,1));
 const end=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()+13,1));
 return {start,end};
};
const sqlTime=date=>date.toISOString().slice(0,19).replace('T',' ');
const allowedUrl=input=>{
 try{
  const u=new URL(input);
  if(u.protocol!=='https:'||u.hostname!=='calendar.google.com'||u.port||u.username||u.password||u.hash)return false;
  return /^\/calendar\/ical\/[^/]+\/(public|private)-[^/]+\/basic\.ics$/i.test(u.pathname) || /^\/calendar\/ical\/[^/]+\/public\/basic\.ics$/i.test(u.pathname);
 }catch{return false}
};
export const calendarAddress=address=>{
 if(typeof address!=='string'||!allowedUrl(address))throw new Error('Only Google Calendar public or secret iCal URLs are accepted');
 return address;
};
// A secret ICS URL is a credential: never include its value in errors or logs.
const safeCalendarError=error=>{
 const message=String(error?.message||error);
 if(/https?:\/\/|\/calendar\/ical\/|private-[^/\s]+/i.test(message))return 'Calendar connection failed; check the iCal URL and network';
 return message.slice(0,500);
};
function publicIP(ip){
 if(net.isIP(ip)===4){
  const a=ip.split('.').map(Number);
  return !(a[0]===0||a[0]===10||a[0]===127||a[0]>=224||a[0]===169&&a[1]===254||a[0]===172&&a[1]>=16&&a[1]<=31||a[0]===192&&a[1]===168||a[0]===100&&a[1]>=64&&a[1]<=127||a[0]===198&&[18,19].includes(a[1]));
 }
 if(net.isIP(ip)===6)return !(/^(::|::1|f[cd]|fe[89ab]|2001:db8:)/i.test(ip)||ip.toLowerCase().startsWith('::ffff:'));
 return false;
}
export async function fetchPublicCalendar(address){
 calendarAddress(address);
 const records=await dns.lookup('calendar.google.com',{all:true});
 if(!records.length||records.some(r=>!publicIP(r.address)))throw new Error('Calendar hostname failed public address validation');
 // Pin the validated address to the HTTPS connection. TLS still verifies calendar.google.com.
 const selected=records[0];
 return await new Promise((resolve,reject)=>{
  let settled=false,size=0;
  const fail=error=>{if(!settled){settled=true;reject(error)}};
  const request=https.get(address,{
   lookup:(_host,options,callback)=>{
    // Node 22 may request DNS records with {all:true}; its callback then
    // requires an array of {address,family} records, not positional arguments.
    if(options?.all)callback(null,[{address:selected.address,family:selected.family}]);
    else callback(null,selected.address,selected.family);
   },
   headers:{Accept:'text/calendar'},timeout:12000,agent:false
  },response=>{
   if(response.statusCode!==200){response.resume();fail(new Error('Calendar returned HTTP '+response.statusCode));return}
   if(Number(response.headers['content-length']||0)>2_000_000){response.destroy();fail(new Error('Calendar feed is too large'));return}
   const chunks=[];
   response.on('data',chunk=>{size+=chunk.length;if(size>2_000_000){response.destroy();fail(new Error('Calendar feed is too large'))}else chunks.push(chunk)});
   response.on('error',fail);
   response.on('end',()=>{
    if(settled)return;
    try{
     const text=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks));
     if(!text.includes('BEGIN:VCALENDAR'))throw new Error('Invalid ICS calendar');
     settled=true;resolve(text);
    }catch(error){fail(error)}
   });
  });
  request.on('timeout',()=>request.destroy(new Error('Calendar request timed out')));
  request.on('error',fail);
 });
}

export function expandCalendar(ics){
 const component=new ICAL.Component(ICAL.parse(ics));
 const {start,end}=windowBounds(),result=[];
 const rangeStart=ICAL.Time.fromJSDate(start,true),rangeEnd=ICAL.Time.fromJSDate(end,true);
 const exceptions=new Map(),masters=[];
 for(const vevent of component.getAllSubcomponents('vevent')){
  const event=new ICAL.Event(vevent);
  if(!event.uid)continue;
  if(event.isRecurrenceException()){
   if(!exceptions.has(event.uid))exceptions.set(event.uid,[]);
   exceptions.get(event.uid).push(vevent);
  }else masters.push(event);
 }
 for(const event of masters){
  for(const exception of exceptions.get(event.uid)||[])event.relateException(exception);
  const push=(occurrence,recurrenceId)=>{
   if((occurrence.item?.component||occurrence.component)?.getFirstPropertyValue('status')==='CANCELLED')return;
   // An iCalendar DATE is a calendar day, not midnight in the host time zone.
   const instant=value=>value.isDate ? new Date(value.toString()+'T00:00:00Z') : value.toJSDate();
   const begin=instant(occurrence.startDate),finish=instant(occurrence.endDate);
   if(finish<=start||begin>=end)return;
   const key=event.uid+'|'+recurrenceId;
   result.push({event_key:key.slice(0,255),title:String((occurrence.item||occurrence).summary||'(Untitled)').slice(0,500),start_at:sqlTime(begin),end_at:sqlTime(finish),all_day:occurrence.startDate.isDate?1:0});
  };
  if(!event.isRecurring()){push(event,'single');continue}
  const iterator=event.iterator();let count=0;
  while(count++<20000){
   const next=iterator.next();if(!next||next.compare(rangeEnd)>0)break;
   const occurrence=event.getOccurrenceDetails(next);
   push(occurrence,next.toString());
  }
  if(count>=20000)throw new Error('Recurrence expansion limit exceeded');
 }
 if(result.length>20000)throw new Error('Too many calendar events');
 return result;
}
const errors=new Map();
export async function syncCalendar(pool,source){
 if(!source.enabled)return;
 if(errors.has(source.id))return;
 errors.set(source.id,true);
 try{
  await pool.execute('UPDATE calendar_sources SET last_attempt_at=UTC_TIMESTAMP() WHERE id=?',[source.id]);
  const parsed=expandCalendar(await fetchPublicCalendar(source.public_ics_url));
  const conn=await pool.getConnection();
  try{
   await conn.beginTransaction();
   const [current]=await conn.execute('SELECT enabled,public_ics_url FROM calendar_sources WHERE id=? FOR UPDATE',[source.id]);
   if(!current.length||!current[0].enabled||current[0].public_ics_url!==source.public_ics_url){await conn.rollback();return}
   await conn.execute('DELETE FROM calendar_events WHERE source_id=?',[source.id]);
   for(const event of parsed)await conn.execute('INSERT INTO calendar_events(source_id,event_key,title,start_at,end_at,all_day) VALUES(?,?,?,?,?,?)',[source.id,event.event_key,event.title,event.start_at,event.end_at,event.all_day]);
   await conn.execute('UPDATE calendar_sources SET last_success_at=UTC_TIMESTAMP(),last_error=NULL WHERE id=?',[source.id]);
   await conn.commit();
  }catch(error){await conn.rollback();throw error}finally{conn.release()}
 }catch(error){
  await pool.execute('UPDATE calendar_sources SET last_error=? WHERE id=?',[safeCalendarError(error),source.id]).catch(()=>{});
  throw error;
 }finally{errors.delete(source.id)}
}
export async function refreshDueCalendars(pool,{limit=100,concurrency=1}={}){
 const [sources]=await pool.execute('SELECT id,public_ics_url,enabled FROM calendar_sources WHERE enabled=1 AND (last_attempt_at IS NULL OR last_attempt_at<UTC_TIMESTAMP()-INTERVAL 15 MINUTE) ORDER BY last_attempt_at IS NOT NULL,last_attempt_at,id LIMIT ?',[limit]);
 let failed=0;
 for(let i=0;i<sources.length;i+=concurrency){
  await Promise.all(sources.slice(i,i+concurrency).map(source=>syncCalendar(pool,source).catch(error=>{
   failed++;console.error('Calendar sync failed',source.id,safeCalendarError(error));
  })));
 }
 return {attempted:sources.length,failed};
}
export function startCalendarScheduler(pool){
 let running=false;
 const tick=async()=>{
  if(running)return;running=true;
  try{
   await refreshDueCalendars(pool);
  }catch(error){
   if(error.code!=='ER_NO_SUCH_TABLE')console.error('Calendar scheduler error',safeCalendarError(error));
  }finally{running=false}
 };
 const timer=setInterval(tick,60_000);timer.unref?.();
 setTimeout(tick,5000).unref?.();
 return ()=>clearInterval(timer);
}
export function createCalendarRouter(pool,requireAuth){
 const router=Router();router.use(requireAuth(pool));
 router.param('householdId',async(req,res,next,id)=>{
  try{
   if(!validId(id))return res.status(400).json({error:'Invalid household'});
   const [rows]=await pool.execute('SELECT role FROM household_memberships WHERE household_id=? AND user_id=?',[id,req.user.id]);
   if(!rows.length)return res.status(404).json({error:'Household not found'});
   req.householdRole=rows[0].role;next();
  }catch(e){next(e)}
 });
 const admin=(req,res,next)=>req.householdRole==='admin'?next():res.status(403).json({error:'Administrator access required'});
 router.get('/:householdId/sources',async(req,res,next)=>{
  try{
   const isAdmin=req.householdRole==='admin';
   const [rows]=await pool.execute(isAdmin?'SELECT id,name,color,enabled,last_attempt_at,last_success_at,last_error FROM calendar_sources WHERE household_id=? ORDER BY id':'SELECT id,name,color FROM calendar_sources WHERE household_id=? AND enabled=1 ORDER BY id',[req.params.householdId]);
   res.setHeader('Cache-Control','no-store');res.json({sources:rows});
  }catch(e){next(e)}
 });
 router.get('/:householdId/events',async(req,res,next)=>{
  try{
   const start=new Date(req.query.start),end=new Date(req.query.end),bounds=windowBounds();
   if(!Number.isFinite(start.getTime())||!Number.isFinite(end.getTime())||end<=start||end.getTime()-start.getTime()>45*86400000)return res.status(400).json({error:'Invalid calendar range'});
   const queryStart=new Date(Math.max(start.getTime(),bounds.start.getTime()));
   const queryEnd=new Date(Math.min(end.getTime(),bounds.end.getTime()));
   if(queryEnd<=queryStart)return res.json({events:[]});
   const [rows]=await pool.execute('SELECT e.event_key,e.title,DATE_FORMAT(e.start_at,\'%Y-%m-%d %H:%i:%s\') AS start_at,DATE_FORMAT(e.end_at,\'%Y-%m-%d %H:%i:%s\') AS end_at,e.all_day,s.id AS source_id,s.name AS source_name,s.color FROM calendar_events e JOIN calendar_sources s ON s.id=e.source_id WHERE s.household_id=? AND s.enabled=1 AND e.start_at<? AND e.end_at>? ORDER BY e.start_at,e.id LIMIT 20000',[req.params.householdId,sqlTime(queryEnd),sqlTime(queryStart)]);
   res.setHeader('Cache-Control','no-store');res.json({events:rows});
  }catch(e){next(e)}
 });
 router.post('/:householdId/sources/test',admin,async(req,res,next)=>{
  try{const feed=await fetchPublicCalendar(req.body?.public_ics_url);const events=expandCalendar(feed);res.json({ok:true,event_count:events.length})}catch(e){res.status(400).json({error:safeCalendarError(e)})}
 });
 router.post('/:householdId/sources',admin,async(req,res,next)=>{
  try{
   const {name,public_ics_url,color='#387BC9'}=req.body||{};
   if(typeof name!=='string'||!name.trim()||name.trim().length>100||!colors.test(color))return res.status(400).json({error:'Invalid calendar'});
   calendarAddress(public_ics_url);
   const conn=await pool.getConnection();
   try{
    await conn.beginTransaction();
    await conn.execute('SELECT id FROM households WHERE id=? FOR UPDATE',[req.params.householdId]);
    const [[{count}]]=await conn.execute('SELECT COUNT(*) AS count FROM calendar_sources WHERE household_id=?',[req.params.householdId]);
    if(count>=5){await conn.rollback();return res.status(409).json({error:'Maximum of five calendars per household'})}
    const [result]=await conn.execute('INSERT INTO calendar_sources(household_id,name,public_ics_url,color) VALUES(?,?,?,?)',[req.params.householdId,name.trim(),public_ics_url,color]);
    await conn.commit();res.status(201).json({id:result.insertId});
   }catch(e){await conn.rollback();throw e}finally{conn.release()}
  }catch(e){if(e.message?.includes('Google Calendar public or secret'))return res.status(400).json({error:e.message});next(e)}
 });
 router.patch('/:householdId/sources/:sourceId',admin,async(req,res,next)=>{
  try{
   if(!validId(req.params.sourceId))return res.status(400).json({error:'Invalid source'});
   const {name,color,enabled,public_ics_url}=req.body||{},sets=[],args=[];
   if(name!==undefined){if(typeof name!=='string'||!name.trim()||name.trim().length>100)return res.status(400).json({error:'Invalid name'});sets.push('name=?');args.push(name.trim())}
   if(color!==undefined){if(!colors.test(color))return res.status(400).json({error:'Invalid colour'});sets.push('color=?');args.push(color)}
   if(enabled!==undefined){if(typeof enabled!=='boolean')return res.status(400).json({error:'Invalid enabled flag'});sets.push('enabled=?');args.push(enabled?1:0)}
   if(public_ics_url!==undefined){calendarAddress(public_ics_url);sets.push('public_ics_url=?','last_attempt_at=NULL');args.push(public_ics_url)}
   if(!sets.length)return res.status(400).json({error:'No changes'});
   const [r]=await pool.execute('UPDATE calendar_sources SET '+sets.join(',')+' WHERE household_id=? AND id=?',[...args,req.params.householdId,req.params.sourceId]);
   if(!r.affectedRows)return res.status(404).json({error:'Calendar not found'});
   res.json({ok:true});
  }catch(e){if(e.message?.includes('public Google'))return res.status(400).json({error:e.message});next(e)}
 });
 router.delete('/:householdId/sources/:sourceId',admin,async(req,res,next)=>{
  try{
   if(!validId(req.params.sourceId))return res.status(400).json({error:'Invalid source'});
   const [r]=await pool.execute('DELETE FROM calendar_sources WHERE household_id=? AND id=?',[req.params.householdId,req.params.sourceId]);
   if(!r.affectedRows)return res.status(404).json({error:'Calendar not found'});
   res.status(204).end();
  }catch(e){next(e)}
 });
 router.post('/:householdId/sources/:sourceId/refresh',admin,async(req,res,next)=>{
  try{
   if(!validId(req.params.sourceId))return res.status(400).json({error:'Invalid source'});
   const [rows]=await pool.execute('SELECT id,enabled,public_ics_url FROM calendar_sources WHERE household_id=? AND id=?',[req.params.householdId,req.params.sourceId]);
   if(!rows.length)return res.status(404).json({error:'Calendar not found'});
   if(!rows[0].enabled)return res.status(409).json({error:'Calendar is disabled'});
   await syncCalendar(pool,rows[0]);res.json({ok:true});
  }catch(e){res.status(502).json({error:safeCalendarError(e)})}
 });
 return router;
}
