import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createAuthRouter, requireAuth } from '../server/auth/routes.js';
import { createHouseholdRouter } from '../server/auth/households.js';
import { hashPassword, tokenHash } from '../server/auth/security.js';

test('API authentication, origin and household role boundaries',async()=>{
 const hash=await hashPassword('TestPassword-2026-long');
 const token='a'.repeat(64);
 const calls=[];
 const pool={
  async execute(sql,args=[]){
   calls.push(sql);
   if(sql.includes('FROM auth_sessions s'))return [[{id:2,email:'member@example.test',display_name:'Member'}]];
   if(sql.includes('FROM household_memberships WHERE household_id='))return [[{role:'member'}]];
   if(sql.includes('FROM household_memberships m JOIN users'))return [[{id:2,email:'member@example.test',role:'member'}]];
   if(sql.includes('FROM users WHERE email='))return [[{id:2,email:'member@example.test',display_name:'Member',password_hash:hash}]];
   if(sql.includes('INSERT INTO auth_sessions'))return [{affectedRows:1}];
   if(sql.includes('FROM users WHERE id='))return [[{password_hash:hash}]];
   if(sql.includes('FROM household_memberships m JOIN households'))return [[]];
   throw Error('Unexpected SQL: '+sql);
  }
 };
 const app=express();app.use(express.json());app.use('/api/auth',createAuthRouter(pool));app.use('/api/households',createHouseholdRouter(pool,requireAuth));
 const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s))});
 try{
  const url='http://127.0.0.1:'+server.address().port;
  const cookie='hm_session='+token;
  const request=(path,options={})=>fetch(url+path,options);
  assert.equal((await request('/api/auth/me')).status,401);
  assert.equal((await request('/api/auth/me',{headers:{Cookie:cookie}})).status,200);
  assert.equal((await request('/api/households/9/members',{headers:{Cookie:cookie}})).status,200);
  assert.equal((await request('/api/households/9/members',{method:'POST',headers:{Cookie:cookie,Origin:url,'Content-Type':'application/json'},body:JSON.stringify({})})).status,403);
  assert.equal((await request('/api/households/9/members/2/reset-password',{method:'POST',headers:{Cookie:cookie,Origin:url,'Content-Type':'application/json'},body:JSON.stringify({new_password:'Another-strong-password'})})).status,403);
  assert.equal((await request('/api/auth/change-password',{method:'POST',headers:{Cookie:cookie,Origin:'http://evil.example','Content-Type':'application/json'},body:'{}'})).status,403);
  assert.equal((await request('/api/auth/login',{method:'POST',headers:{Origin:'http://evil.example','Content-Type':'application/json'},body:'{}'})).status,403);
  const login=await request('/api/auth/login',{method:'POST',headers:{Origin:url,'Content-Type':'application/json'},body:JSON.stringify({email:'member@example.test',password:'TestPassword-2026-long'})});
  assert.equal(login.status,200);
  assert.match(login.headers.get('set-cookie'),/HttpOnly/);
  assert.ok(calls.some(sql=>sql.includes('INSERT INTO auth_sessions')));
 }finally{await new Promise(resolve=>server.close(resolve))}
});
