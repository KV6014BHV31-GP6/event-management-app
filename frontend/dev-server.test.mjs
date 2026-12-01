import {test} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {mkdtemp, mkdir, writeFile, symlink, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve, sep, basename} from 'node:path';
import {createDevServer} from './dev-server.mjs';

const listen = server => new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`)));
const close = server => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aO7sAAAAASUVORK5CYII=', 'base64');
const EVENT_ID = 'A'.repeat(20) + '-';
const SUBMISSION_ID = '12345678-1234-4234-8234-123456789abc';
const OPERATION_ID = 'abcdef12-3456-4789-9abc-def012345678';
const DOCUMENT_PATH = `/api/v2/events/${EVENT_ID}/offline-submissions/${SUBMISSION_ID}/documents/${OPERATION_ID}`;

test('account proxy preserves exact recovery boundary, no-store and only reset cookie deletion', async () => {
  const id='32d09655-a694-411a-8530-7330927ebc80', op='9de5cc2a-ea0a-11ef-9cd2-0242ac120002';
  const prefix='/api/v2/operations', observed=[];
  const upstream=http.createServer(async(req,res)=>{
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    observed.push({path:req.url,method:req.method,capability:req.headers['x-account-recovery'],cookie:req.headers.cookie,body:Buffer.concat(chunks).toString()});
    res.writeHead(200,{'Content-Type':'application/json','Set-Cookie':[
      'refresh_token=""; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=strict',
      'unrelated=must-not-forward; Path=/', 'refresh_token=must-not-forward; Path=/'
    ]});res.end('{}');
  });
  const server=createDevServer({upstream:await listen(upstream)}),base=await listen(server);
  const paths=[['GET','/me/profile'],['POST','/me/profile'],['GET',`/me/profile/receipts/${op}`],
    ['POST','/account-recovery/challenges'],['GET',`/account-recovery/challenges/${id}/demo-message`],
    ['POST',`/account-recovery/challenges/${id}/reset`],['GET',`/account-recovery/challenges/${id}/receipts/${op}`]];
  try {
    for(const [method,path]of paths){
      const response=await fetch(base+prefix+path,{method,headers:{'Content-Type':'application/json','X-Account-Recovery':'synthetic-recovery-capability',Cookie:'refresh_token=must-not-forward'},body:method==='POST'?'{}':undefined});
      assert.equal(response.status,200,path);assert.equal(response.headers.get('cache-control'),'no-store');
      const cookies=response.headers.getSetCookie();
      assert.deepEqual(cookies,path.endsWith('/reset')?['refresh_token=""; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=strict']:[]);
    }
    assert.equal(observed.length,paths.length);assert(observed.every(row=>row.cookie===undefined));
    for(const row of observed)assert.equal(row.capability,/\/account-recovery\/challenges\/[^/]+\/(reset|receipts\/)/.test(row.path)?'synthetic-recovery-capability':undefined);
    for(const [method,path]of [['DELETE','/me/profile'],['POST',`/account-recovery/challenges/${id}/demo-message`],['GET',`/account-recovery/challenges/${id}/reset`],['GET',`/me/profile/receipts/not-a-uuid`],['GET',`/account-recovery/challenges/${id}/receipts/${op}?secret=must-not-forward`]]){
      const response=await fetch(base+prefix+path,{method});assert([400,405].includes(response.status),path);
    }
    assert.equal(observed.length,paths.length);
  }finally{await close(server);await close(upstream);}
});

test('journey proxy admits explicit operations and preserves scoped guest headers without broadening methods', async () => {
  const observed = [];
  const upstream = http.createServer(async (req, res) => {
    observed.push({path:req.url, grant:req.headers['x-guest-grant'], challenge:req.headers['x-demo-challenge'], application:req.headers['x-application-key']});
    for await (const part of req) {};
    res.writeHead(403, {'Content-Type':'application/json'});
    res.end(JSON.stringify({detail:{code:'FORBIDDEN',message:'Synthetic denied actor'}}));
  });
  const upstreamUrl = await listen(upstream);
  const server = createDevServer({upstream:upstreamUrl}); const base = await listen(server);
  try {
    const suffixes = ['/accounts', `/events/${EVENT_ID}/promotion/pause`, `/events/${EVENT_ID}/attendance/intents`];
    for (const suffix of suffixes) {
      const response = await fetch(base+'/api/v2/operations'+suffix,{method:'POST',headers:{'Content-Type':'application/json','X-Guest-Grant':'synthetic-grant','X-Demo-Challenge':'synthetic-challenge','X-Application-Key':'synthetic-capability-forwarding-fixture'},body:'{}'});
      assert.equal(response.status,403);
      assert.equal((await response.json()).detail.code,'FORBIDDEN');
      assert.equal(response.headers.get('cache-control'),'no-store');
    }
    assert.equal(observed.length,3);
    assert(observed.every(row=>row.grant==='synthetic-grant'&&row.challenge==='synthetic-challenge'&&row.application==='synthetic-capability-forwarding-fixture'));
    for (const [method,suffix] of [['DELETE','/accounts'],['POST','/arbitrary'],['GET','/accounts/../../private']]) {
      const response=await fetch(base+'/api/v2/operations'+suffix,{method});
      assert([403,405].includes(response.status));
    }
    assert.equal(observed.length,3);
  } finally {await close(server);await close(upstream);}
});
const requestRaw = (base, path, method = 'GET', headers, body) => new Promise((resolve, reject) => {
  const url = new URL(base);
  const request = http.request({hostname:url.hostname, port:url.port, path, method, headers}, response => {
    const parts = [];
    response.on('data', part => parts.push(part));
    response.on('end', () => resolve({status:response.statusCode, headers:response.headers, body:Buffer.concat(parts)}));
  });
  request.on('error', reject); request.end(body);
});

const TRUSTED_HTTPS_ORIGIN = 'https://private-demo.example.invalid';

test('trusted HTTPS origin admits only the configured host and same-origin writes', async () => {
  const calls = [];
  const upstream = http.createServer(async (req, res) => {
    const parts = [];
    for await (const part of req) parts.push(part);
    calls.push({path:req.url, auth:req.headers.authorization, cookie:req.headers.cookie,
      body:Buffer.concat(parts).toString()});
    res.writeHead(201, {'Content-Type':'application/json', 'Set-Cookie':'refresh_token=synthetic; Path=/'});
    res.end('{}');
  });
  const upstreamUrl = await listen(upstream);
  const server = createDevServer({upstream:upstreamUrl, trustedHttpsOrigin:TRUSTED_HTTPS_ORIGIN + '/'});
  const base = await listen(server);
  const loopbackHost = new URL(base).host;
  const host = new URL(TRUSTED_HTTPS_ORIGIN).host;
  const postPath = '/api/v1/auth/login';
  try {
    assert.equal((await requestRaw(base, '/dev-server.mjs', 'GET', {Host:host})).status, 200);
    const head = await requestRaw(base, '/dev-server.mjs', 'HEAD', {Host:host});
    assert.equal(head.status, 200);
    assert.equal(head.body.length, 0);
    const post = await requestRaw(base, postPath, 'POST', {Host:host, Origin:TRUSTED_HTTPS_ORIGIN,
      'Content-Type':'application/json', Authorization:'Bearer synthetic', Cookie:'refresh_token=synthetic'}, '{}');
    assert.equal(post.status, 201);
    assert.equal(post.headers['cache-control'], 'no-store');
    assert.equal(post.headers['set-cookie'], undefined);
    assert.equal((await requestRaw(base, postPath, 'POST', {Host:loopbackHost, Origin:base}, '{}')).status, 201);
    for (const headers of [
      {Host:'other.example.invalid', Origin:TRUSTED_HTTPS_ORIGIN},
      {Host:host.toUpperCase(), Origin:TRUSTED_HTTPS_ORIGIN},
      {Host:host + ':443', Origin:TRUSTED_HTTPS_ORIGIN},
      {Host:host, Origin:'https://other.example.invalid'},
      {Host:host, Origin:'http://' + host},
      {Host:host, Origin:base},
      {Host:host, Origin:TRUSTED_HTTPS_ORIGIN + '/'},
      {Host:host, Origin:'null'},
      {Host:host, Origin:''},
      {Host:host},
      {Host:host, Origin:[TRUSTED_HTTPS_ORIGIN, 'https://other.example.invalid']},
      {Host:loopbackHost, Origin:TRUSTED_HTTPS_ORIGIN},
      {Host:'other.example.invalid', Origin:TRUSTED_HTTPS_ORIGIN, 'X-Forwarded-Host':host, 'X-Forwarded-Proto':'https'},
      {Host:host, 'X-Forwarded-Host':host, 'X-Forwarded-Proto':'https', 'X-Forwarded-Origin':TRUSTED_HTTPS_ORIGIN},
    ]) assert.equal((await requestRaw(base, postPath, 'POST', headers, '{}')).status, 403, JSON.stringify(headers));
    const duplicateHost = ['Host', host, 'Host', 'other.example.invalid'];
    assert.equal((await requestRaw(base, '/dev-server.mjs', 'GET', duplicateHost)).status, 403);
    assert.equal((await requestRaw(base, '/dev-server.mjs', 'GET', {Host:host, Origin:'null'})).status, 403);
    assert.equal((await requestRaw(base, '/api/v2/unknown', 'POST', {Host:host, Origin:TRUSTED_HTTPS_ORIGIN}, '{}')).status, 405);
    assert.deepEqual(calls, [
      {path:postPath, auth:'Bearer synthetic', cookie:undefined, body:'{}'},
      {path:postPath, auth:undefined, cookie:undefined, body:'{}'},
    ]);
  } finally { await close(server); await close(upstream); }
});

test('trusted HTTPS origin is off by default and rejects invalid configuration', async () => {
  const server = createDevServer();
  const base = await listen(server);
  try {
    assert.equal((await requestRaw(base, '/dev-server.mjs')).status, 200);
    assert.equal((await requestRaw(base, '/dev-server.mjs', 'GET', {Host:new URL(TRUSTED_HTTPS_ORIGIN).host})).status, 403);
  } finally { await close(server); }

  for (const invalid of [
    '', 123, 'http://private-demo.example.invalid', 'https://user:secret@private-demo.example.invalid',
    'https://@private-demo.example.invalid', 'https://*.example.invalid',
    TRUSTED_HTTPS_ORIGIN + '/other', TRUSTED_HTTPS_ORIGIN + '/./',
    TRUSTED_HTTPS_ORIGIN + '?', TRUSTED_HTTPS_ORIGIN + '/?q=1',
    TRUSTED_HTTPS_ORIGIN + '#', TRUSTED_HTTPS_ORIGIN + '/#fragment',
    ' ' + TRUSTED_HTTPS_ORIGIN, TRUSTED_HTTPS_ORIGIN + '\n',
    'https://private-demo.example.inva\tlid', 'https://private-demo..example.invalid',
    'https:private-demo.example.invalid', 'https://%70rivate-demo.example.invalid',
    'https://private-demo.example.invalid.', 'https://private-demo.example.invalid:443',
    'https://private-demo.example.invalid:0', 'https://private-demo.example.invalid:65536',
    'https://private-demo.example.invalid\\', 'https://PRIVATE-DEMO.example.invalid',
    'https://localhost:8080',
  ]) {
    assert.throws(() => createDevServer({trustedHttpsOrigin:invalid}), {
      message:'trustedHttpsOrigin must be a canonical HTTPS origin for a non-loopback host.',
    });
  }
});

async function imageFixture() {
  const directory = await mkdtemp(join(tmpdir(), 'nu-proxy-'));
  const uploads = join(directory, 'uploads');
  await mkdir(join(uploads, 'events'), {recursive:true});
  await mkdir(join(directory, 'outside'));
  await writeFile(join(uploads, 'events', 'pixel.png'), PNG);
  await writeFile(join(directory, 'outside', 'pixel.png'), PNG);
  return {directory, uploads, async remove() {
    // Only remove this exact mkdtemp-owned directory, never a calculated parent.
    assert.ok(resolve(directory).startsWith(resolve(tmpdir()) + sep));
    assert.ok(basename(directory).startsWith('nu-proxy-'));
    await rm(directory, {recursive:true, force:true});
  }};
}

test('proxy preserves JSON body, bearer header, query and API failure status', async () => {
  const upstream = http.createServer(async (req, res) => {
    let body = ''; for await (const part of req) body += part;
    assert.equal(req.url, '/api/v1/auth/login?page=2');
    assert.equal(req.headers.authorization, 'Bearer synthetic-test-token');
    assert.deepEqual(JSON.parse(body), {username:'synthetic',password:'synthetic'});
    res.writeHead(401, {'Content-Type':'application/json'}); res.end('{"detail":"Incorrect username or password"}');
  });
  const upstreamUrl = await listen(upstream);
  const server = createDevServer({upstream:upstreamUrl}); const base = await listen(server);
  try {
    const result = await fetch(base + '/api/v1/auth/login?page=2', {method:'POST', headers:{'Content-Type':'application/json',Authorization:'Bearer synthetic-test-token'}, body:JSON.stringify({username:'synthetic',password:'synthetic'})});
    assert.equal(result.status, 401); assert.match((await result.json()).detail, /Incorrect/);
    assert.equal(result.headers.get('cache-control'), 'no-store');
  } finally { await close(server); await close(upstream); }
});

test('static server serves module MIME, blocks private files and cross-site calls', async () => {
  const server = createDevServer(); const base = await listen(server);
  try {
    const script = await fetch(base + '/dev-server.mjs');
    assert.equal(script.status,200); assert.match(script.headers.get('content-type'),/javascript/);
    for (const path of ['/.env', '/%2e%2e%2fbackend/.env']) assert.equal((await fetch(base + path)).status,403);
    assert.equal((await fetch(base + '/api/v1/events', {headers:{Origin:'https://example.invalid'}})).status,403);
    const hostStatus = await new Promise((resolve, reject) => {
      const request = http.get(base + '/', {headers:{Host:'example.invalid'}}, response => {response.resume(); resolve(response.statusCode);});
      request.on('error', reject);
    });
    assert.equal(hostStatus,403);
    assert.equal((await fetch(base + '/api/v1/events', {method:'DELETE'})).status,405);
  } finally { await close(server); }
});

test('unavailable backend is a visible 502; no mock data is substituted', async () => {
  const dummy = http.createServer(); const upstream = await listen(dummy); await close(dummy);
  const server = createDevServer({upstream}); const base = await listen(server);
  try { const result = await fetch(base + '/api/v1/events'); assert.equal(result.status,502); assert.match((await result.json()).detail,/unavailable/); }
  finally { await close(server); }
});

test('proxy refuses remote upstream origins', () => {
  for (const upstream of ['https://example.com', 'http://example.com', 'http://127.0.0.1:8000/other']) assert.throws(() => createDevServer({upstream}), /loopback/);
});

test('v2 proxy admits only exact reviewed sync/file/organizer routes and preserves no-store auth boundary', async () => {
  const calls = []; const fileId = '01K00000000000000000000001'; const uuid = '12345678-1234-4234-8234-123456789abc';
  const upstream = http.createServer(async (req, res) => { req.resume(); calls.push({ path: req.url, method: req.method, auth: req.headers.authorization, cookie: req.headers.cookie }); res.writeHead(200, {'Content-Type':req.url.includes('/content') ? 'application/pdf' : 'application/json', 'Content-Disposition':'attachment; filename="synthetic.pdf"'}); res.end('{}'); });
  const server = createDevServer({upstream:await listen(upstream)}); const base = await listen(server);
  try {
    for (const [method, path] of [['GET', `/api/v2/files/${fileId}/content`], ['GET', '/api/v2/me/events?page=1&pageSize=6'], ['GET', '/api/v2/analytics/registrations'], ['POST', `/api/v2/registrations/${fileId}/cancel`], ['POST', `/api/v2/events/${EVENT_ID}/offline-batches`], ['GET', `/api/v2/events/${EVENT_ID}/offline-batches/${uuid}`], ['GET', `/api/v2/events/${EVENT_ID}/offline-submissions/${uuid}`]]) {
      const result = await fetch(base + path, {method, headers:{Authorization:'Bearer synthetic',Cookie:'must-not-forward'}, body:method==='POST' ? '{}' : undefined}); assert.equal(result.status,200,path); assert.equal(result.headers.get('cache-control'),'no-store'); if (path.includes('/content')) assert.match(result.headers.get('content-disposition'),/synthetic.pdf/);
    }
    for (const [method,path] of [['GET','/api/v2/unknown'],['DELETE',`/api/v2/files/${fileId}/content`],['POST',`/api/v2/events/${EVENT_ID}/offline-batches/${uuid}`],['GET',`/api/v2/files/${fileId}/content/`],['GET',`/api/v2/files/%30${fileId.slice(1)}/content`],['GET',`/api/v2/events/${EVENT_ID}/offline-batches/${uuid.toUpperCase()}`]]) assert.equal((await fetch(base+path,{method})).status,405,path);
    assert.equal(calls.length,7); assert.ok(calls.every(row=>row.auth==='Bearer synthetic' && row.cookie===undefined));
  } finally { await close(server); await close(upstream); }
});

test('offline document GET and PUT preserve the receipt, bearer and origin boundaries', async () => {
  const calls = [];
  const authorization = 'Bearer synthetic-document';
  const upstream = http.createServer((req, res) => {
    req.resume();
    calls.push([req.method, req.url, req.headers.authorization, req.headers.cookie]);
    const status = !req.headers.authorization ? 401 : req.method === 'GET' ? 200 : 307;
    res.writeHead(status, {'Content-Type':'application/json', 'Set-Cookie':'private=synthetic',
      Authorization:authorization, ...(status === 307 && {Location:'/unexpected'})});
    res.end(JSON.stringify(status === 200 ? {operation_id:OPERATION_ID} : {detail:'Synthetic upstream response'}));
  });
  const server = createDevServer({upstream:await listen(upstream)});
  const base = await listen(server);
  try {
    const headers = {Origin:base, Authorization:authorization, Cookie:'private=synthetic'};
    for (const [method, sentHeaders, status] of [['GET', headers, 200], ['PUT', headers, 307], ['GET', {}, 401]]) {
      const response = await fetch(base + DOCUMENT_PATH, {method, headers:sentHeaders, redirect:'manual'});
      assert.equal(response.status, status, method);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      for (const name of ['authorization', 'set-cookie', 'location']) assert.equal(response.headers.get(name), null);
      const expected = status === 200 ? {operation_id:OPERATION_ID} : {detail:'Synthetic upstream response'};
      assert.deepEqual(await response.json(), expected);
    }
    for (const method of ['POST', 'PATCH', 'DELETE', 'HEAD']) {
      assert.equal((await fetch(base + DOCUMENT_PATH, {method})).status, 405, method);
    }
    for (const path of [DOCUMENT_PATH.replace(EVENT_ID, 'short'), DOCUMENT_PATH.replace(SUBMISSION_ID, 'invalid'),
      DOCUMENT_PATH.replace(OPERATION_ID, OPERATION_ID.replace('-4789', '-1789')),
      DOCUMENT_PATH.replace('/documents/', '/files/'), DOCUMENT_PATH + '/content', DOCUMENT_PATH + '/']) {
      for (const method of ['GET', 'PUT']) assert.equal((await fetch(base + path, {method})).status, 405, path);
    }
    assert.equal((await fetch(base + DOCUMENT_PATH, {method:'PUT', headers:{...headers, Origin:'https://example.invalid'}})).status, 403);
    assert.deepEqual(calls, [
      ['GET', DOCUMENT_PATH, authorization, undefined], ['PUT', DOCUMENT_PATH, authorization, undefined],
      ['GET', DOCUMENT_PATH, undefined, undefined],
    ]);
  } finally { await close(server); await close(upstream); }
});

test('offline document PUT carries an 8 MiB multipart file inside a bounded transport envelope', async () => {
  const fileLimit = 8 * 1024 * 1024;
  const wireLimit = fileLimit + 64 * 1024;
  const bytes = Buffer.alloc(fileLimit, 0xa5);
  bytes.write('%PDF-1.7');
  const name = 'synthetic.pdf';
  let calls = 0;
  const upstream = http.createServer(async (req, res) => {
    calls++;
    const form = await new Response(req, {headers:req.headers}).formData();
    const file = form.get('file');
    if (file.size > fileLimit) {
      res.writeHead(413, {'Content-Type':'application/json'});
      res.end('{"detail":"File exceeds8MiB."}');
      return;
    }
    const intact = Buffer.from(await file.arrayBuffer()).equals(bytes);
    res.writeHead(200, {'Content-Type':'application/json'});
    res.end(JSON.stringify({name:file.name, type:file.type, size:file.size, intact}));
  });
  const server = createDevServer({upstream:await listen(upstream)});
  const base = await listen(server);
  try {
    const form = new FormData();
    form.set('file', new Blob([bytes], {type:'application/pdf'}), name);
    const receipt = {name, type:'application/pdf', size:fileLimit, intact:true};
    const upload = await fetch(base + DOCUMENT_PATH, {method:'PUT', body:form});
    assert.equal(upload.status, 200);
    assert.deepEqual(await upload.json(), receipt);

    // Pad the MIME epilogue so the file is unchanged at both wire boundaries.
    const encoded = new Response(form);
    const multipart = Buffer.from(await encoded.arrayBuffer());
    assert.ok(multipart.length > fileLimit && multipart.length < wireLimit);
    const padded = Buffer.alloc(wireLimit + 1, 0x20);
    multipart.copy(padded);
    const headers = {'Content-Type':encoded.headers.get('content-type')};
    const atLimit = await fetch(base + DOCUMENT_PATH, {method:'PUT', headers, body:padded.subarray(0, wireLimit)});
    assert.equal(atLimit.status, 200);
    assert.deepEqual(await atLimit.json(), receipt);
    const overLimit = await fetch(base + DOCUMENT_PATH, {method:'PUT', headers, body:padded});
    assert.equal(overLimit.status, 413);
    assert.deepEqual(await overLimit.json(), {detail:'Request too large.'});
    assert.equal(calls, 2);

    // One extra file byte still fits on the wire. Preserve the backend's rejection.
    form.set('file', new Blob([bytes, 'x'], {type:'application/pdf'}), name);
    const overFileLimit = await fetch(base + DOCUMENT_PATH, {method:'PUT', body:form});
    assert.equal(overFileLimit.status, 413);
    assert.deepEqual(await overFileLimit.json(), {detail:'File exceeds8MiB.'});
    assert.equal(calls, 3);
  } finally { await close(server); await close(upstream); }
});

test('larger body allowance on v2 files preserves the old 1MiB routes', async () => {
  let requests=0; const upstream=http.createServer(async(req,res)=>{ requests++; const parts=[];for await(const part of req)parts.push(part);assert.equal(req.url,'/api/v2/files');assert.equal(Buffer.concat(parts).length,1024*1024+1);res.writeHead(201,{'Content-Type':'application/json'});res.end('{}'); });
  const server=createDevServer({upstream:await listen(upstream)});const base=await listen(server);
  try { assert.equal((await fetch(base+'/api/v2/files',{method:'POST',headers:{Authorization:'Bearer synthetic'},body:Buffer.alloc(1024*1024+1)})).status,201);assert.equal((await fetch(base+'/api/v2/files',{method:'POST',body:Buffer.alloc(8*1024*1024+64*1024+1)})).status,413);assert.equal((await fetch(base+`/api/v2/events/${EVENT_ID}/offline-batches`,{method:'POST',body:Buffer.alloc(1024*1024+1)})).status,413);assert.equal(requests,1); } finally{await close(server);await close(upstream);}
});

test('PATCH is forwarded only for an exact public event identifier', async () => {
  const receipts = [];
  const upstream = http.createServer(async (req, res) => {
    const parts = []; for await (const part of req) parts.push(part);
    receipts.push({method:req.method, path:req.url, body:Buffer.concat(parts).toString(), auth:req.headers.authorization});
    res.writeHead(200, {'Content-Type':'application/json'}); res.end('{"saved":true}');
  });
  const upstreamUrl = await listen(upstream);
  const server = createDevServer({upstream:upstreamUrl}); const base = await listen(server);
  const id = EVENT_ID;
  try {
    const response = await fetch(`${base}/api/v1/events/${id}`, {method:'PATCH', headers:{'Content-Type':'application/json', Authorization:'Bearer synthetic'}, body:'{"title":"Revised"}'});
    assert.equal(response.status, 200);
    assert.deepEqual(receipts, [{method:'PATCH', path:`/api/v1/events/${id}`, body:'{"title":"Revised"}', auth:'Bearer synthetic'}]);
    for (const path of ['/api/v1/users', '/api/v1/events', `/api/v1/events/${id}/registrations`, '/api/v1/events/short', `/api/v1/events/${id}/`, `/api/v1/events/%41${id.slice(1)}`]) {
      assert.equal((await fetch(base + path, {method:'PATCH', body:'{}'})).status, 405, path);
    }
    assert.equal(receipts.length, 1);
  } finally { await close(server); await close(upstream); }
});

test('multipart upload preserves bytes and boundary within the existing body limit', async () => {
  const boundary = 'nu-synthetic-boundary';
  const payload = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="folder"\r\n\r\nevents\r\n--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="pixel.png"\r\nContent-Type: image/png\r\n\r\n`),
    PNG, Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  let requests = 0;
  const upstream = http.createServer(async (req, res) => {
    requests += 1;
    const parts = []; for await (const part of req) parts.push(part);
    assert.equal(req.url, '/api/v1/files');
    assert.equal(req.headers['content-type'], `multipart/form-data; boundary=${boundary}`);
    assert.deepEqual(Buffer.concat(parts), payload);
    assert.equal(req.headers.cookie, undefined);
    res.writeHead(201, {'Content-Type':'application/json', 'Set-Cookie':'refresh_token=synthetic; Secure; HttpOnly'});
    res.end('{"filename":"pixel.png","url":"/uploads/events/pixel.png","provider":"local"}');
  });
  const server = createDevServer({upstream:await listen(upstream)}); const base = await listen(server);
  try {
    const response = await fetch(base + '/api/v1/files', {method:'POST', headers:{'Content-Type':`multipart/form-data; boundary=${boundary}`, Cookie:'refresh_token=synthetic'}, body:payload});
    assert.equal(response.status, 201);
    assert.equal((await response.json()).url, '/uploads/events/pixel.png');
    assert.equal(response.headers.get('set-cookie'), null);
    const oversized = await fetch(base + '/api/v1/files', {method:'POST', headers:{'Content-Type':`multipart/form-data; boundary=${boundary}`}, body:Buffer.alloc(1024 * 1024 + 1)});
    assert.equal(oversized.status, 413);
    assert.equal(requests, 1);
  } finally { await close(server); await close(upstream); }
});

test('write timeout outcomes stay unknown and are not replayed', async () => {
  let requests = 0;
  const upstream = http.createServer((req, res) => { requests += 1; req.resume(); });
  const server = createDevServer({upstream:await listen(upstream), timeout:35}); const base = await listen(server);
  try {
    for (const [method, path] of [['POST', '/api/v1/files'], ['PATCH', `/api/v1/events/${EVENT_ID}`], ['PUT', DOCUMENT_PATH]]) {
      const result = await fetch(base + path, {method, body:'synthetic'});
      assert.equal(result.status, 504);
      assert.match((await result.json()).detail, /unknown.*Do not submit it again/);
    }
    assert.equal(requests, 3);
  } finally { await close(server); await close(upstream); }
});

test('a disconnected write is a visible unknown 502, not a retry instruction', async () => {
  const dummy = http.createServer(); const upstream = await listen(dummy); await close(dummy);
  const server = createDevServer({upstream}); const base = await listen(server);
  try {
    const response = await fetch(base + '/api/v1/files', {method:'POST', body:'synthetic'});
    assert.equal(response.status, 502);
    assert.match((await response.json()).detail, /unknown.*Do not submit it again/);
  } finally { await close(server); }
});

test('local image serving is explicit, read-only, raster-only and byte-preserving', async () => {
  assert.throws(() => createDevServer({uploadRoot:'uploads'}), /absolute/);
  const fixture = await imageFixture();
  const unconfigured = createDevServer(); const noImages = await listen(unconfigured);
  const server = createDevServer({uploadRoot:fixture.uploads}); const base = await listen(server);
  try {
    assert.equal((await fetch(noImages + '/uploads/events/pixel.png')).status, 404);
    const image = await fetch(base + '/uploads/events/pixel.png');
    assert.equal(image.status, 200); assert.equal(image.headers.get('content-type'), 'image/png');
    assert.equal(image.headers.get('x-content-type-options'), 'nosniff');
    assert.deepEqual(Buffer.from(await image.arrayBuffer()), PNG);
    const head = await requestRaw(base, '/uploads/events/pixel.png', 'HEAD');
    assert.equal(head.status, 200); assert.equal(Number(head.headers['content-length']), PNG.length); assert.equal(head.body.length, 0);
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) assert.equal((await requestRaw(base, '/uploads/events/pixel.png', method)).status, 405);
    for (const [name, bytes] of [['fake.png','<html>not an image</html>'], ['vector.svg','<svg/>'], ['secret.txt','synthetic-only'], ['.env','synthetic-only']]) {
      await writeFile(join(fixture.uploads, name), bytes);
      assert.equal((await requestRaw(base, '/uploads/' + name)).status, 403, name);
    }
    assert.equal((await fetch(base + '/uploads/events/')).status, 403);
    assert.equal((await fetch(base + '/uploads/missing.png')).status, 404);
  } finally { await close(server); await close(unconfigured); await fixture.remove(); }
});

test('local images reject traversal, backslashes and Windows alternate streams', async () => {
  const fixture = await imageFixture(); const server = createDevServer({uploadRoot:fixture.uploads}); const base = await listen(server);
  try {
    for (const path of ['/uploads/../outside/pixel.png', '/uploads/%2e%2e/outside/pixel.png', '/uploads/%2e%2e%2foutside/pixel.png', '/uploads/events%5c..%5c..%5coutside%5cpixel.png', '/uploads/events/pixel.png:secret.png']) {
      assert.equal((await requestRaw(base, path)).status, 403, path);
    }
  } finally { await close(server); await fixture.remove(); }
});

test('local images reject an external symlink or Windows junction', async t => {
  const fixture = await imageFixture();
  let server;
  try {
    try { await symlink(join(fixture.directory, 'outside'), join(fixture.uploads, 'linked'), 'junction'); }
    catch (error) {
      if (['EPERM', 'EACCES', 'ENOSYS'].includes(error.code)) { t.skip(`OS refused synthetic symlink/junction: ${error.code}`); return; }
      throw error;
    }
    server = createDevServer({uploadRoot:fixture.uploads}); const base = await listen(server);
    const response = await fetch(base + '/uploads/linked/pixel.png');
    assert.equal(response.status, 403);
    assert.notDeepEqual(Buffer.from(await response.arrayBuffer()), PNG);
  } finally { if (server) await close(server); await fixture.remove(); }
});

test('upload receipt proxy preserves the original operation and exact read boundary', async (t) => {
  const received = [];
  const upstream = http.createServer(async (req, res) => {
    for await (const part of req) {};
    received.push({method:req.method,path:req.url,operation:req.headers['x-upload-operation-id'],auth:req.headers.authorization});
    res.writeHead(req.method==='POST'?201:403, {'Content-Type':'application/json'});
    res.end(JSON.stringify({detail:'synthetic scoped response'}));
  });
  const upstreamUrl=await listen(upstream);
  t.after(() => close(upstream));
  for (const trusted of [null,TRUSTED_HTTPS_ORIGIN]) {
    const server=createDevServer({upstream:upstreamUrl,trustedHttpsOrigin:trusted});
    const base=await listen(server), start=received.length;
    const headers={'Content-Type':'multipart/form-data; boundary=demo','Authorization':'Bearer synthetic-scope','X-Upload-Operation-Id':OPERATION_ID,
      ...(trusted?{Host:new URL(trusted).host,Origin:trusted}:{})};
    try {
      const upload=await requestRaw(base,'/api/v2/files','POST',headers,'--demo--');
      assert.equal(upload.status,201);
      assert.equal(received.at(-1).operation,OPERATION_ID);
      const path='/api/v2/files/receipts/'+OPERATION_ID;
      const receipt=await requestRaw(base,path,'GET',headers);
      assert.equal(receipt.status,403);
      assert.equal(receipt.headers['cache-control'],'no-store');
      assert.equal(received.at(-1).path,path);
      assert.equal(received.at(-1).auth,'Bearer synthetic-scope');
      assert.equal(received.at(-1).operation,undefined);
      for (const [method,bad] of [['POST',path],['HEAD',path],['GET',path+'/content'],['GET','/api/v2/files/receipts/not-a-uuid']]) {
        assert.equal((await requestRaw(base,bad,method,headers)).status,405,method+' '+bad);
      }
      assert.equal(received.length,start+2);
      await requestRaw(base,'/api/v1/events','GET',headers);
      assert.equal(received.at(-1).operation,undefined);
    } finally {await close(server);}
  }
});
