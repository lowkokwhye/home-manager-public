import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';

const origin = 'http://127.0.0.1:3081';
let ready = false;
for (let i = 0; i < 35 && !ready; i++) {
  try { ready = (await fetch(origin+'/api/health',{signal:AbortSignal.timeout(1000)})).ok; }
  catch {}
  if (!ready) await sleep(1000);
}
assert(ready, 'Docker staging health check never became ready');
assert.match(await (await fetch(origin)).text(), /<title>Home Manager/);
const phase = process.argv[2];
assert(phase==='setup'||phase==='verify');
const credentials = { email:'compose@example.invalid',password:'Staging1234' };
let cookie;
async function request(path,status,method='GET',body,extraHeaders={}) {
  const res = await fetch(origin+'/api'+path,{method,headers:{origin,...(cookie?{cookie}:{}),...extraHeaders,
    ...(body&&!(body instanceof Uint8Array)?{'content-type':'application/json'}:{})},
    ...(body?{body:body instanceof Uint8Array?body:JSON.stringify(body)}:{})});
  const text=await res.text();
  assert.equal(res.status,status,path+': '+text.slice(0,200));
  if(res.headers.get('set-cookie'))cookie=res.headers.get('set-cookie').split(';')[0];
  return res.headers.get('content-type')?.includes('application/json') ? JSON.parse(text) : text;
}
if (phase==='setup') {
  await request('/setup',201,'POST',{...credentials,name:'Docker CI',household:'Staging'},
    {'x-setup-token':process.env.STAGING_SETUP_TOKEN});
}
await request('/auth/login',200,'POST',credentials);
const me = await request('/auth/me',200);
const base = '/announcements/'+me.households[0].household_id;
const guides = '/howtos/'+me.households[0].household_id;
if(phase==='setup') {
  const a=await request(base,201,'POST',{subject:'Staging marker',content:'Created before recreation'});
  await request(base+'/'+a.id+'/attachments',201,'POST',new TextEncoder().encode('Persistent attachment'),
    {'content-type':'application/octet-stream','x-file-name':'staging.txt'});
  const g=await request(guides,201,'POST',{title:'Persistent guide',instructions:'Created before recreation'});
  await request(guides+'/'+g.id+'/attachments',201,'POST',new TextEncoder().encode('Persistent guide attachment'),
    {'content-type':'application/octet-stream','x-file-name':'guide.txt'});
} else {
  const feed=await request(base,200);
  const a=feed.announcements.find(x=>x.subject==='Staging marker');
  assert(a);
  const url=base+'/'+a.id+'/attachments';
  const list=await request(url,200);
  assert.equal(await request(url+'/'+list.attachments[0].id,200),'Persistent attachment');
  const g=(await request(guides,200)).guides.find(x=>x.title==='Persistent guide');
  assert(g);
  const guideFiles=guides+'/'+g.id+'/attachments';
  const files=await request(guideFiles,200);
  assert.equal(await request(guideFiles+'/'+files.attachments[0].id,200),'Persistent guide attachment');
}
console.log('Docker staging '+phase+' passed.');
