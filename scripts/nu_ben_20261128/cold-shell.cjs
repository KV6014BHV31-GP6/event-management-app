// Compare public-shell navigation under the same proxy with independent profiles.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createHash,randomUUID} = require('node:crypto');
const { chromium } = require('E:/NU_ROSE_RELEASE_20261118/runtime-rose-20261118/browser-tools/node_modules/playwright');
const [out,event] = process.argv.slice(2);
const base = 'http://127.0.0.1:8758';
const run = process.env.NU_EVAL_RUN;
const runtime = JSON.parse(fs.readFileSync(path.join(run,'runtime.json')));
const password = JSON.parse(fs.readFileSync(path.join(run,'private/fixtures.json'))).seed;
const evidence = {source_sha:runtime.source_sha,event,origin:base,tests:[]};
const persist = () => fs.writeFileSync(path.join(out,'cold-shell.json'),JSON.stringify(evidence,null,2));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const dist=path.join(run,'source/frontend/rose-pulse-react/dist');
const markPath='/images/r4/rose-mark.svg';
const shellPaths=['/index.html','/icon.svg','/manifest.webmanifest','/images/community-lake.jpg',markPath,
  ...fs.readdirSync(path.join(dist,'assets')).filter(n=>/\.(?:js|css)$/.test(n)).map(n=>'/assets/'+n)].sort();
function checkCache(snapshot) {
  assert.deepEqual(snapshot.entries.map(e=>new URL(e.url).pathname).sort(),shellPaths);
  for(const e of snapshot.entries){
    const u=new URL(e.url);
    assert.equal(u.origin,base);
    assert.equal(u.search,'');
    assert.equal(e.status,200);
    assert.equal(e.sha256,digest(fs.readFileSync(path.join(dist,u.pathname))));
  }
}
async function localDocument(page) {
  return page.evaluate(async()=>{
    const get=r=>new Promise((ok,bad)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>bad(r.error)});
    const db=await get(indexedDB.open('rose-demo-synthetic-offline-v1'));
    try {
      const tx=db.transaction(['drafts','documentBytes']);
      const [[draft],[file]]=await Promise.all(['drafts','documentBytes'].map(s=>get(tx.objectStore(s).getAll())));
      const sha=await crypto.subtle.digest('SHA-256',file.bytes);
      return {event:draft.event_public_id,submission:draft.client_submission_id,fileOperation:draft.documents[0].operation_id,
        associated:file.key.endsWith(draft.documents[0].operation_id),size:file.bytes.byteLength,state:draft.state,
        sha256:Array.from(new Uint8Array(sha),n=>n.toString(16).padStart(2,'0')).join('')};
    } finally {db.close();}
  });
}
async function queueSample(page) {
  const form=page.locator('form').filter({has:page.locator('input[name=national_id]')});
  for(const [name,value] of Object.entries({first_name:'Synthetic',last_name:'Reload',phone:'TEST',national_id:'RELOAD-'+randomUUID()}))
    await form.locator('[name='+name+']').fill(value);
  await form.locator('[name=gender]').selectOption('female');
  await form.locator('[name=age_group_code]').selectOption('18_29');
  await form.locator('input[type=file]').setInputFiles(path.resolve(out,'Sample-B.png'));
  await form.getByRole('checkbox').check();
  await form.getByRole('button',{name:'Save draft on this device'}).click();
  await page.getByRole('button',{name:'Queue for manual sync'}).click();
  await page.getByText('Pending sync',{exact:true}).waitFor();
}

async function serviceWorker(page) {
  return page.evaluate(async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    const entries = [];
    for (const cacheName of await caches.keys()) {
      const cache = await caches.open(cacheName);
      for (const request of await cache.keys()) {
        const response = await cache.match(request);
        const digest = await crypto.subtle.digest('SHA-256', await response.arrayBuffer());
        entries.push({cacheName,url:request.url,status:response.status,
          sha256:[...new Uint8Array(digest)].map(n=>n.toString(16).padStart(2,'0')).join('')});
      }
    }
    return {active:reg?.active?.state,scope:reg?.scope,controller:navigator.serviceWorker.controller?.scriptURL,entries};
  });
}
async function navigate(page,url,reload=false) {
  try {
    const res=reload ? await page.reload({waitUntil:'domcontentloaded'}) : await page.goto(url,{waitUntil:'domcontentloaded'});
    await page.locator('main').waitFor({timeout:7000});
    await page.waitForFunction(()=>document.querySelector('main')?.innerText.trim(),null,{timeout:8000});
    const main=page.locator('main');
    await page.waitForFunction(()=>/Offline registration drafts|Staff access required|local drafts/i.test(document.querySelector('main')?.innerText||''),null,{timeout:8000}).catch(()=>{});
    return {status:res.status(),fromServiceWorker:res.fromServiceWorker(),url:page.url(),offline:await page.evaluate(()=>!navigator.onLine),
      headings:await main.locator('h1,h2').allTextContents(),main_lead:(await main.innerText()).slice(0,180),
      workspace:await main.getByRole('heading',{name:'Offline registration drafts',exact:true}).isVisible()};
  } catch(e) {
    return {error:e.message.split('\n')[0]};
  }
}
async function test(flavor,pathname) {
  const parent=fs.realpathSync(os.tmpdir());
  const profile=fs.mkdtempSync(path.join(parent,'nu-shell-'));
  const args={headless:true,chromiumSandbox:true};
  if(flavor==='installed') args.executablePath='C:/Program Files/Google/Chrome/Application/chrome.exe';
  const url=base+pathname+'?view=offline&event='+event;
  const item={flavor,pathname,url};
  evidence.tests.push(item);
  let context;
  let complete=false;
  try {
    context=await chromium.launchPersistentContext(profile,args);
    item.version=context.browser().version();
    let page=context.pages()[0] || await context.newPage();
    await page.goto(base+'/?view=login');
    await page.getByLabel('Username',{exact:true}).fill('ben_leader');
    await page.getByLabel('Password',{exact:true}).fill(password);
    const loginIdentity=page.waitForResponse(r=>r.url()===base+'/api/v1/users/me' && r.status()===200);
    await page.getByRole('button',{name:'Log in',exact:true}).click();
    await page.getByLabel('Password',{exact:true}).waitFor({state:'detached'});
    const actor=await (await loginIdentity).json();
    assert.equal(actor.role,'leader');
    await page.goto(url);
    await page.getByRole('button',{name:'Download selected event'}).waitFor();
    await page.getByRole('button',{name:'Download selected event'}).click();
    await page.getByText(/Public event details downloaded and read back locally/).waitFor();
    await page.waitForFunction(()=>Boolean(navigator.serviceWorker.controller),null,{timeout:12000});
    item.warmup=await serviceWorker(page);
    const index=item.warmup.entries.find(entry=>new URL(entry.url).pathname==='/index.html');
    assert.equal(index.sha256,runtime.served_sha256['index.html']);
    checkCache(item.warmup);
    await context.setOffline(true);
    await queueSample(page);
    // Observe only the product's reads during the subsequent reload. The
    // evaluator itself opens IndexedDB only after consent has been given.
    await page.addInitScript(()=>{
      window.draftReads=[];
      for (const op of ['get','getAll','getAllKeys','openCursor','openKeyCursor','count']){
        const original=IDBObjectStore.prototype[op];
        IDBObjectStore.prototype[op]=function(...args){
          if(['drafts','documentBytes'].includes(this.name))window.draftReads.push([this.name,op]);
          return original.apply(this,args);
        };
      }
    });
    item.warmReload=await navigate(page,url,true);
    assert.equal(item.warmReload.status,200);
    assert.equal(item.warmReload.fromServiceWorker,true);
    const unlock=page.getByRole('button',{name:'Unlock local synthetic drafts',exact:true});
    await unlock.waitFor();
    assert(await unlock.isDisabled());
    assert.equal(await page.getByText(/Reference ending|Sample-B\.png/).count(),0);
    item.readsBeforeConsent=await page.evaluate(()=>window.draftReads);
    assert.deepEqual(item.readsBeforeConsent,[]);
    await page.getByLabel(/I understand this unlocks/).check();
    await unlock.click();
    await page.getByText('Pending sync',{exact:true}).waitFor();
    await page.getByText('Cached local identity only',{exact:true}).waitFor();
    item.local=await localDocument(page);
    assert(item.local.associated && item.local.event===event && item.local.state==='pending_sync');
    assert.equal(item.local.sha256,digest(fs.readFileSync(path.join(out,'Sample-B.png'))));
    await page.locator('.offline-queue').screenshot({path:path.join(out,flavor+(pathname==='/'?'-root':'-index')+'-consented.png')});
    const requests=[];
    page.on('request',r=>{if(r.url().startsWith(base+'/api/')) requests.push({method:r.method(),path:new URL(r.url()).pathname})});
    await context.setOffline(false);
    await page.waitForTimeout(1200);
    item.autoWrites=requests.filter(r=>!['GET','HEAD','OPTIONS'].includes(r.method));
    assert.deepEqual(item.autoWrites,[]);
    for(const action of ['Download selected event','Manually sync selected event']){
      const start=requests.length;
      const fresh=page.waitForResponse(r=>r.url()===base+'/api/v1/users/me' && r.status()===200);
      const batch=action.startsWith('Manually')?page.waitForResponse(r=>r.url().endsWith('/offline-batches') && r.request().method()==='POST'):null;
      await page.getByRole('button',{name:action,exact:true}).click();
      const current=await (await fresh).json();
      assert.equal(current.id,actor.id);
      assert.equal(current.role,actor.role);
      if(batch) {
        const r=await batch;
        assert.equal(r.status(),200);
        const saved=await r.json();
        assert.equal(saved.items[0].client_submission_id,item.local.submission);
        assert.equal(saved.items[0].outcome,'accepted');
        item.registration=saved.items[0].registration_id;
        await page.getByText('Synced — not approved',{exact:true}).waitFor();
      } else await page.getByText(/Public event details downloaded and read back locally/).waitFor();
      const flow=requests.slice(start);
      assert.equal(flow[0].path,'/api/v1/users/me');
      assert(flow.some(r=>r.path.includes(event)));
      (item.manual??=[]).push({action,freshSameStaff:true,requests:flow});
    }
    persist();
    await context.close();
    context=await chromium.launchPersistentContext(profile,{...args,offline:true});
    page=context.pages()[0] || await context.newPage();
    const failures=[];
    page.on('requestfailed',r=>failures.push({path:new URL(r.url()).pathname,error:r.failure()?.errorText}));
    item.cold=await navigate(page,url);
    item.failures=failures;
    persist();
    assert.equal(item.cold.status,200);
    assert.equal(item.cold.fromServiceWorker,true);
    item.coldSW=await serviceWorker(page);
    checkCache(item.coldSW);
    const markResponse=page.waitForResponse(r=>r.url()===base+markPath);
    item.logo=await page.evaluate(async pathname=>{
      const r=await fetch(pathname);
      const digest=await crypto.subtle.digest('SHA-256',await r.arrayBuffer());
      return {status:r.status,type:r.headers.get('content-type'),sha256:Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('')};
    },markPath);
    item.logo.fromServiceWorker=(await markResponse).fromServiceWorker();
    assert(item.logo.fromServiceWorker && item.logo.status===200 && item.logo.sha256===digest(fs.readFileSync(path.join(dist,markPath))));
    complete=true;
  } catch(e) {
    item.harnessError=e.message.split('\n')[0].replaceAll(password,'[redacted]');
    item.errorAt=String(e.stack).split('\n').find(s=>s.includes('cold-shell.cjs:'))?.trim();
    item.retainedProfile=profile;
  } finally {
    if(context) await context.close();
    assert.equal(path.dirname(fs.realpathSync(profile)),parent);
    assert(path.basename(profile).startsWith('nu-shell-'));
    if(complete) fs.rmSync(profile,{recursive:true,maxRetries:4,retryDelay:250});
    persist();
  }
}
(async()=>{
  for(const flavor of ['installed','bundled']) for(const pathname of ['/','/index.html']) await test(flavor,pathname);
  process.exitCode=Number(evidence.tests.some(t=>t.harnessError || !t.warmReload?.workspace || !t.cold?.workspace));
})().catch(()=>{persist();process.exitCode=1;});
