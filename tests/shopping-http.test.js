import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {createShoppingRouter} from '../server/shopping.js';

test('shopping routes reject unauthenticated users and non-household members',async()=>{
 const pool={async execute(sql){if(sql.includes('FROM household_memberships'))return [[]];throw Error('Unexpected database query: '+sql)}};
 const requireAuth=()=> (req,res,next)=>req.headers['x-test-user']==='yes'?(req.user={id:42},next()):res.status(401).json({error:'Authentication required'});
 const app=express();app.use(express.json());app.use('/api/shopping',createShoppingRouter(pool,requireAuth));
 const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s))});
 try{
  const base='http://127.0.0.1:'+server.address().port;
  const anonymous=await fetch(base+'/api/shopping/1/items');
  assert.equal(anonymous.status,401);
  const outsider=await fetch(base+'/api/shopping/1/items',{headers:{'x-test-user':'yes'}});
  assert.equal(outsider.status,404);
  const stream=await fetch(base+'/api/shopping/1/events',{headers:{'x-test-user':'yes'}});
  assert.equal(stream.status,404);
 }finally{await new Promise(resolve=>server.close(resolve))}
});

test('shopping catalog validation and duplicate response',async()=>{
 let inTransaction=false;
 const conn={
  async beginTransaction(){inTransaction=true},
  async rollback(){inTransaction=false},
  async commit(){inTransaction=false},
  async execute(sql){
   if(sql.startsWith('INSERT INTO shopping_catalog'))return [{affectedRows:1}];
   if(sql.startsWith('SELECT id FROM shopping_catalog'))return [[{id:9}]];
   if(sql.startsWith('SELECT id,quantity FROM shopping_list_items'))return [[{id:12,quantity:'2 cartons'}]];
   throw Error('Unexpected SQL: '+sql);
  },
  release(){}
 };
 const pool={
  async execute(sql){if(sql.includes('INSERT INTO household_write_limits'))return [{affectedRows:1}];if(sql.includes('FROM household_memberships'))return [[{role:'member'}]];throw Error('Unexpected SQL: '+sql)},
  async getConnection(){return conn}
 };
 const requireAuth=()=> (req,res,next)=>{req.user={id:7};next()};
 const app=express();app.use(express.json());app.use('/api/shopping',createShoppingRouter(pool,requireAuth));
 const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s))});
 try{
  const base='http://127.0.0.1:'+server.address().port;
  const request=body=>fetch(base+'/api/shopping/1/items',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  assert.equal((await request({item_name:'',quantity:'2'})).status,400);
  const response=await request({item_name:'Milk',quantity:'2 cartons'});
  assert.equal(response.status,409);
  assert.equal((await response.json()).existing_id,12);
  assert.equal(inTransaction,false);
 }finally{await new Promise(resolve=>server.close(resolve))}
});
