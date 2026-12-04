import test from 'node:test';
import assert from 'node:assert/strict';
import {purgeAnnouncements} from '../server/announcement-cleanup.js';

test('retention purge removes expired and deleted announcements in a transaction',async()=>{
 const calls=[];
 const connection={
  beginTransaction:async()=>calls.push('begin'),
  execute:async(sql)=>{calls.push(sql);return [[{id:10},{id:11}]]},
  query:async(sql,ids)=>{calls.push([sql,ids])},
  commit:async()=>calls.push('commit'),
  rollback:async()=>calls.push('rollback'),
  release:()=>calls.push('release')
 };
 const total=await purgeAnnouncements({getConnection:async()=>connection});
 assert.equal(total,2);
 assert.match(calls[1],/expires_at<=UTC_TIMESTAMP\(\)/);
 assert.match(calls[1],/deleted_at<=UTC_TIMESTAMP\(\)-INTERVAL 30 DAY/);
 assert.deepEqual(calls[2][1],[10,11]);
 assert.equal(calls.includes('commit'),true);
 assert.equal(calls.includes('rollback'),false);
});

test('retention purge rolls back on database failure',async()=>{
 let rolledBack=false,released=false;
 const conn={
  beginTransaction:async()=>{},
  execute:async()=>{throw Error('database unavailable')},
  rollback:async()=>{rolledBack=true},
  release:()=>{released=true}
 };
 await assert.rejects(purgeAnnouncements({getConnection:async()=>conn}),/database unavailable/);
 assert.equal(rolledBack,true);
 assert.equal(released,true);
});
