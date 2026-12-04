import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {createServer} from 'node:http';
import {createAnnouncementsRouter} from '../server/announcements.js';
import {createAnnouncementAttachmentRouter} from '../server/announcement-attachments.js';

async function fixture(){
 const statements=[];
 const pool={
  async execute(sql,args=[]){
   statements.push({sql,args});
   if(sql.includes('INSERT INTO household_write_limits'))return [{affectedRows:1}];
   if(sql.includes('FROM household_memberships WHERE'))return [args[1]===99?[]:[{role:args[1]===2?'member':'admin'}]];
   if(sql.includes('FROM announcements a JOIN household_memberships m'))return [args[0]===99||args[2]===99?[]:[{id:10,author_id:1,role:args[0]===2?'member':'admin'}]];
   if(sql.includes('SELECT author_id FROM announcements'))return [args[1]===99?[]:[{author_id:1}]];
   if(sql.includes('SELECT c.author_id FROM announcement_comments'))return [[{author_id:1}]];
   return [[]];
  }
 };
 const auth=()=> (req,_res,next)=>{req.user={id:Number(req.get('x-test-user')||1)};next()};
 const app=express();app.use(express.json());
 app.use('/api/announcements',createAnnouncementAttachmentRouter(pool,auth));
 app.use('/api/announcements',createAnnouncementsRouter(pool,auth));
 app.use((err,_req,res,_next)=>res.status(500).json({error:err.message}));
 const server=createServer(app);
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const url='http://127.0.0.1:'+server.address().port;
 return {statements,request:(path,user=1,options={})=>fetch(url+'/api/announcements'+path,{...options,headers:{'x-test-user':String(user),'content-type':'application/json',...options.headers}}),close:()=>new Promise(resolve=>server.close(resolve))};
}
test('non-members cannot list or create household announcements',async()=>{
 const f=await fixture();
 try{
  assert.equal((await f.request('/99',99)).status,404);
  assert.equal((await f.request('/99',99,{method:'POST',body:JSON.stringify({subject:'a',content:'b'})})).status,404);
 }finally{await f.close()}
});
test('members can read but cannot create, pin or delete announcements',async()=>{
 const f=await fixture();
 try{
  assert.equal((await f.request('/2',2)).status,200);
  const body=JSON.stringify({subject:'test',content:'hello'});
  assert.equal((await f.request('/2',2,{method:'POST',body})).status,403);
  assert.equal((await f.request('/2/10',2,{method:'DELETE'})).status,403);
  assert.equal((await f.request('/2/10/pin',2,{method:'POST'})).status,403);
 }finally{await f.close()}
});
test('only original author may edit; other admins cannot edit',async()=>{
 const f=await fixture();
 try{
  const options={method:'PATCH',body:JSON.stringify({subject:'test',content:'hello'})};
  assert.equal((await f.request('/1/10',3,options)).status,403);
  assert.equal((await f.request('/1/10',1,options)).status,200);
 }finally{await f.close()}
});
test('cross-household attachment access is denied before any file query',async()=>{
 const f=await fixture();
 try{
  assert.equal((await f.request('/99/10/attachments',99)).status,404);
  assert.equal((await f.request('/99/10/attachments/5',99)).status,404);
  assert.equal(f.statements.some(x=>x.sql.includes('FROM announcement_attachments')),false);
 }finally{await f.close()}
});
test('member and other admin cannot upload attachments',async()=>{
 const f=await fixture();
 try{
  const options={method:'POST',headers:{'content-type':'application/octet-stream','x-file-name':'note.txt'},body:Buffer.from('hello')};
  assert.equal((await f.request('/2/10/attachments',2,options)).status,403);
  assert.equal((await f.request('/1/10/attachments',3,options)).status,403);
 }finally{await f.close()}
});
test('comment ownership blocks edits, while admins may delete',async()=>{
 const f=await fixture();
 try{
  assert.equal((await f.request('/1/10/comments/5',3,{method:'PATCH',body:JSON.stringify({content:'edited'})})).status,403);
  assert.equal((await f.request('/2/10/comments/5',2,{method:'DELETE'})).status,403);
  assert.equal((await f.request('/1/10/comments/5',3,{method:'DELETE'})).status,204);
 }finally{await f.close()}
});
