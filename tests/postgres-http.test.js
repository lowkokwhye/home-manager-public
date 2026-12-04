import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApp } from '../server/app.js';
import { createPostgresDatabase, postgresStatement } from '../server/postgres.js';

test('PostgreSQL parameter conversion does not reinterpret quoted text', () => {
  assert.equal(postgresStatement("SELECT '?' AS question, ? AS bound", 1), "SELECT '?' AS question, $1 AS bound");
  assert.throws(() => postgresStatement('SELECT ?, ?', 1), /parameter count/);
});

test('PostgreSQL staging HTTP flow: setup, sign-in and household features', { skip: !process.env.HM_TEST_POSTGRES_URL }, async () => {
  process.env.SETUP_TOKEN = 'a'.repeat(64);
  const db = createPostgresDatabase({connectionString:process.env.HM_TEST_POSTGRES_URL});
  const server = createApp(db).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  let cookie;
  async function request(path, status, method = 'GET', body, headers = {}) {
    const response = await fetch(origin + '/api' + path, { method, headers: {
      origin, ...(cookie ? {cookie} : {}), ...(body ? {'content-type':'application/json'} : {}), ...headers
    }, ...(body ? {body: JSON.stringify(body)} : {}) });
    const text = await response.text();
    assert.equal(response.status, status, path + ': ' + text.slice(0,300));
    const session = response.headers.get('set-cookie');
    if (session) cookie = session.split(';')[0];
    return text ? JSON.parse(text) : null;
  }
  try {
    assert.equal((await request('/health', 200)).status, 'ok');
    assert.equal((await request('/setup', 200)).available, true);
    const credentials = {email:'staging@example.invalid',password:'Staging1234'};
    const setup = {...credentials,name:'Staging User',household:'Staging Household'};
    await request('/setup',403,'POST',setup,{'x-setup-token':'b'.repeat(64)});
    await request('/setup',201,'POST',setup,{'x-setup-token':process.env.SETUP_TOKEN});
    await request('/setup',409,'POST',setup,{'x-setup-token':process.env.SETUP_TOKEN});
    assert.equal((await request('/setup',200)).available, false);
    await request('/auth/login',200,'POST',credentials);
    const me = await request('/auth/me',200);
    const id = me.households[0].household_id;
    assert(Number.isSafeInteger(id));
    const shopping = '/shopping/' + id;
    const item = await request(shopping+'/items',201,'POST',{item_name:'Milk'});
    await request(shopping+'/items',409,'POST',{item_name:'Milk'});
    await request(shopping+'/items/'+item.id,200,'PATCH',{is_bought:true});
    assert.equal((await request(shopping+'/items',200)).items[0].is_bought,1);
    await request(shopping+'/common',201,'POST',{item_name:'Milk',default_quantity:'2'});
    assert.equal((await request(shopping+'/catalog?q=milk&common=1',200)).items[0].default_quantity,'2');
    const a = '/announcements/' + id;
    const announcement = await request(a,201,'POST',{subject:'Hello',content:'World'});
    const feed=await request(a,200);
    assert(feed.announcements.some(entry=>entry.id===announcement.id));

    const comments = a + '/' + announcement.id + '/comments';
    assert.equal((await request(comments,201,'POST',{content:'Thanks!'})).id > 0,true);
    await db.execute("UPDATE household_write_limits SET request_count=19, reset_at=statement_timestamp()+INTERVAL '60 seconds' WHERE user_id=? AND scope=?", [me.user.id,'announcement-comments']);
    const results = await Promise.all(['First update','Second update'].map(content =>
      fetch(origin + '/api' + comments, {
        method:'POST',headers:{origin,cookie,'content-type':'application/json'},
        body:JSON.stringify({content})
      })
    ));
    assert.deepEqual(results.map(response=>response.status).sort(), [201,429]);
    assert.equal(results.find(response=>response.status===429).headers.get('retry-after'),'60');
    await Promise.all(results.map(response=>response.text()));
    assert.equal((await request(comments,200)).comments.length,2);
    // A depleted comment budget must not block shopping.
    await request(shopping+'/items/'+item.id,200,'PATCH',{notes:'Buy if on discount'});
    await db.execute("UPDATE household_write_limits SET request_count=60, reset_at=statement_timestamp()+INTERVAL '60 seconds' WHERE user_id=? AND scope=?", [me.user.id,'shopping']);
    await request(shopping+'/items/'+item.id,429,'PATCH',{notes:'Do not save'});
    assert.equal((await request(shopping+'/items',200)).items[0].notes,'Buy if on discount');
    await db.execute("UPDATE household_write_limits SET reset_at=statement_timestamp()-INTERVAL '1 second' WHERE user_id=?", [me.user.id]);
    await request(comments,201,'POST',{content:'After reset'});
    await request(shopping+'/items/'+item.id,200,'PATCH',{notes:'After reset'});
    await request('/contacts/'+id,200);
    await request('/howtos/'+id,201,'POST',{title:'Wi-Fi instructions',instructions:'Use the guest network'});
    assert.equal((await request('/howtos/'+id,200)).guides.length,1);
    const today=new Date(), tomorrow=new Date(+today+86400000);
    await request('/calendar/'+id+'/events?start='+today.toISOString()+'&end='+tomorrow.toISOString(),200);
    await request('/shopping/'+(id+1000)+'/items',404);
    await request('/auth/logout',204,'POST');
    await request('/auth/me',401);
  } finally {
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
    await db.end();
  }
});
