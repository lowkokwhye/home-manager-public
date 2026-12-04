import test from 'node:test';
import assert from 'node:assert/strict';
import {sameOrigin,secureRequest,publicOrigin} from '../server/auth/routes.js';

function request(origin, host='localhost:3080', peer='192.0.2.10', proto='https') {
  return {get(name){return ({origin,host,'x-forwarded-proto':proto})[name.toLowerCase()]},socket:{remoteAddress:peer},secure:false};
}
test('configured public origin accepts only exact scheme, host and port',()=>{
  const old=process.env.APP_PUBLIC_URL;
  try {
    process.env.APP_PUBLIC_URL='https://homehub.home.example.com:13080';
    assert.equal(sameOrigin(request('https://homehub.home.example.com:13080')),true);
    assert.equal(sameOrigin(request('http://homehub.home.example.com:13080')),false);
    assert.equal(sameOrigin(request('https://homehub.home.example.com')),false);
    assert.equal(sameOrigin(request('https://attacker.example')),false);
    assert.equal(secureRequest(request('https://homehub.home.example.com:13080')),true);
  } finally {if(old===undefined) delete process.env.APP_PUBLIC_URL; else process.env.APP_PUBLIC_URL=old}
});
test('unconfigured origin uses legacy peer-aware protocol validation',()=>{
  const url=process.env.APP_PUBLIC_URL,proxy=process.env.TRUSTED_PROXY_IP;
  try{
    delete process.env.APP_PUBLIC_URL;
    process.env.TRUSTED_PROXY_IP='192.0.2.10';
    assert.equal(sameOrigin(request('https://example.test','example.test')),true);
    assert.equal(sameOrigin(request('https://example.test','example.test','192.0.2.5')),false);
    assert.equal(sameOrigin(request('http://example.test','example.test','192.0.2.5')),true);
  } finally {
    if(url===undefined)delete process.env.APP_PUBLIC_URL;else process.env.APP_PUBLIC_URL=url;
    if(proxy===undefined)delete process.env.TRUSTED_PROXY_IP;else process.env.TRUSTED_PROXY_IP=proxy;
  }
});
test('reject malformed public origin',()=>{
  const old=process.env.APP_PUBLIC_URL;
  try {
    process.env.APP_PUBLIC_URL='https://example.test/path';
    assert.throws(()=>publicOrigin(),/APP_PUBLIC_URL/);
  }finally{if(old===undefined)delete process.env.APP_PUBLIC_URL;else process.env.APP_PUBLIC_URL=old}
});
