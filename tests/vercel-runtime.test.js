import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import handler, { apiRequestUrl } from '../api/router.js';

test('Vercel handler fails closed when preview services are unconfigured', async () => {
  const server=createServer((req,res)=>handler(req,Object.assign(res,{
    status(code){this.statusCode=code;return this;},
    json(value){this.setHeader('content-type','application/json');this.end(JSON.stringify(value));}
  }))).listen(0,'127.0.0.1');
  await once(server,'listening');
  try {
    delete process.env.BLOB_READ_WRITE_TOKEN;
    const result=await fetch('http://127.0.0.1:'+server.address().port+'/api/health');
    assert.equal(result.status,503);
    assert.equal((await result.json()).error,'Staging services are not configured');
  } finally {
    server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
  }
});

test('Vercel routes nested API requests through one function', () => {
  assert.equal(apiRequestUrl('/api/router?__hm_route=auth%2Fme'), '/api/auth/me');
  assert.equal(apiRequestUrl('/api/calendar/7/events?start=today&__hm_route=calendar%2F7%2Fevents'), '/api/calendar/7/events?start=today');
  assert.equal(apiRequestUrl('/api/router?__hm_route=..%2Foutside'), null);
  assert.equal(apiRequestUrl('/api/router'), null);
});
