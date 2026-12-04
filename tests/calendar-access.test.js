import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {createServer} from 'node:http';
import {createCalendarRouter} from '../server/calendar.js';

test('calendar routes enforce household membership and administrator-only mutations',async()=>{
 const queries=[];
 const pool={execute:async(sql,args)=>{
  queries.push({sql,args});
  if(sql.includes('FROM household_memberships')){
   if(String(args[0])==='99')return [[]];
   return [[{role:String(args[1])==='1'?'admin':'member'}]];
  }
  if(sql.includes('FROM calendar_sources'))return [[{id:7,name:'School',color:'#336699'}]];
  if(sql.includes('FROM calendar_events'))return [[{event_key:'x',title:'School event',start_at:'2026-10-21 01:00:00',end_at:'2026-10-21 02:00:00',all_day:0,source_id:7,source_name:'School',color:'#336699'}]];
  return [[]];
 }};
 const app=express();app.use(express.json());
 app.use('/api/calendar',createCalendarRouter(pool,()=> (req,_res,next)=>{req.user={id:Number(req.get('x-test-user')||2)};next()}));
 const server=createServer(app);
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const base='http://127.0.0.1:'+server.address().port;
 const request=(path,method='GET',user=2)=>fetch(base+'/api/calendar/'+path,{method,headers:{'x-test-user':String(user),'Content-Type':'application/json'},body:method==='GET'?undefined:JSON.stringify({name:'Test',public_ics_url:'https://calendar.google.com/calendar/ical/test/public/basic.ics',color:'#336699'})});
 try{
  assert.equal((await request('99/sources')).status,404,'outsider cannot list sources');
  assert.equal((await request('99/events?start=2026-10-20T00:00:00Z&end=2026-10-22T00:00:00Z')).status,404,'outsider cannot read events');
  assert.equal((await request('1/sources')).status,200,'member can view sources');
  assert.equal((await request('1/sources','POST')).status,403,'member cannot create sources');
  assert.equal((await request('1/sources/7','PATCH')).status,403,'member cannot modify sources');
  assert.equal((await request('1/sources/7','DELETE')).status,403,'member cannot delete sources');
  assert.equal((await request('1/sources/7/refresh','POST')).status,403,'member cannot refresh sources');
  assert.equal((await request('1/sources/test','POST')).status,403,'member cannot test sources');
  assert.equal((await request('1/sources', 'GET',1)).status,200,'admin can view sources');
  assert.equal(queries.some(q=>q.sql.includes('FROM household_memberships')),true);
 }finally{await new Promise((resolve,reject)=>server.close(err=>err?reject(err):resolve()))}
});
