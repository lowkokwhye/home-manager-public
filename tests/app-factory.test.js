import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApp } from '../server/app.js';

test('application factory serves health without starting background jobs', async () => {
  let available = true;
  const pool = { async query(sql) {
    assert.equal(sql, 'SELECT 1');
    if (!available) throw new Error('test unavailable');
    return [[{1: 1}]];
  }};
  const server = createApp(pool).listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const url = 'http://127.0.0.1:' + server.address().port + '/api/health';
    const healthy = await fetch(url);
    assert.equal(healthy.status, 200);
    assert.deepEqual(await healthy.json(), {status:'ok'});
    assert.equal(healthy.headers.get('cache-control'), 'no-store');
    assert.equal(healthy.headers.get('x-content-type-options'), 'nosniff');
    available = false;
    const unhealthy = await fetch(url);
    assert.equal(unhealthy.status, 503);
    assert.deepEqual(await unhealthy.json(), {status:'unavailable'});
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});
