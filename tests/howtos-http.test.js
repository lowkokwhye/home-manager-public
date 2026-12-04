import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {createHowtoRouter} from '../server/howtos.js';
async function harness(role){
 const calls=[];
 const pool={
  async execute(sql,args=[]){
   calls.push({sql,args});
   if(sql.includes('FROM household_memberships'))return [[{role}]];
   if(sql.includes('SELECT id FROM howto_guides'))return [[{id:1}]];
   if(sql.includes('FROM howto_guides WHERE household_id'))return [[{id:1,title:'Karaoke',description:'',instructions:'Connect power',created_at:'2026-11-04',updated_at:'2026-11-04'}]];
   if(sql.includes('FROM howto_links'))return [[]];
   if(sql.includes('FROM howto_attachments'))return [[]];
   if(sql.includes('DELETE FROM howto_guides'))return [{affectedRows:1}];
   throw Error('Unexpected SQL: '+sql);
  },
  async getConnection(){return {beginTransaction:async()=>{},commit:async()=>{},rollback:async()=>{},release(){},async execute(sql,args=[]){calls.push({sql,args});if(sql.includes('INSERT INTO howto_guides'))return [{insertId:7}];return [{affectedRows:1}]}}}
 };
 const app=express();app.use(express.json());app.use('/api/howtos',createHowtoRouter(pool,()=> (req,_res,next)=>{req.user={id:2};next()}));
 const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s))});
 return {url:'http://127.0.0.1:'+server.address().port,calls,close:()=>new Promise(resolve=>server.close(resolve))};
}
test('members may list and read guides but cannot write or upload',async()=>{
 const h=await harness('member');try{
  const get=await fetch(h.url+'/api/howtos/1');assert.equal(get.status,200);assert.equal((await get.json()).guides[0].title,'Karaoke');
  const headers={'Content-Type':'application/json'};
  for(const [method,path] of [['POST','/api/howtos/1'],['PUT','/api/howtos/1/1'],['DELETE','/api/howtos/1/1'],['DELETE','/api/howtos/1/1/attachments/1']]){
   assert.equal((await fetch(h.url+path,{method,headers,body:method==='DELETE'?undefined:JSON.stringify({title:'Test',instructions:'Test'})})).status,403);
  }
  assert.equal((await fetch(h.url+'/api/howtos/1/1/attachments',{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:'file'})).status,403);
 }finally{await h.close()}
});
test('admin can create guide; unsafe URLs rejected',async()=>{
 const h=await harness('admin');try{
  const post=body=>fetch(h.url+'/api/howtos/1',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  assert.equal((await post({title:'Bad',links:[{label:'x',url:'javascript:alert(1)'}]})).status,400);
  assert.equal((await post({title:'Karaoke',instructions:'Plug in',links:[{label:'Manual',url:'https://example.org/manual'}]})).status,201);
  assert.ok(h.calls.some(c=>c.sql.includes('INSERT INTO howto_links')));
 }finally{await h.close()}
});
