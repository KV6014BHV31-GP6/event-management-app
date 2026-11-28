// Compare public-shell navigation under the same proxy with independent profiles.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('E:/NU_ROSE_RELEASE_20261118/runtime-rose-20261118/browser-tools/node_modules/playwright');
const [out,event] = process.argv.slice(2);
const base = 'http://127.0.0.1:8758';
const run = process.env.NU_EVAL_RUN;
const runtime = JSON.parse(fs.readFileSync(path.join(run,'runtime.json')));
const password = JSON.parse(fs.readFileSync(path.join(run,'private/fixtures.json'))).seed;
const evidence = {source_sha:runtime.source_sha,event,origin:base,tests:[]};
const persist = () => fs.writeFileSync(path.join(out,'cold-shell.json'),JSON.stringify(evidence,null,2));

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
  try {
    context=await chromium.launchPersistentContext(profile,args);
    item.version=context.browser().version();
    let page=context.pages()[0] || await context.newPage();
    await page.goto(base+'/?view=login');
    await page.getByLabel('Username',{exact:true}).fill('ben_leader');
    await page.getByLabel('Password',{exact:true}).fill(password);
    await page.getByRole('button',{name:'Log in',exact:true}).click();
    await page.getByLabel('Password',{exact:true}).waitFor({state:'detached'});
    await page.goto(url);
    await page.getByRole('button',{name:'Download selected event'}).waitFor();
    await page.waitForFunction(()=>Boolean(navigator.serviceWorker.controller),null,{timeout:12000});
    item.warmup=await serviceWorker(page);
    const index=item.warmup.entries.find(entry=>new URL(entry.url).pathname==='/index.html');
    assert.equal(index.sha256,runtime.served_sha256['index.html']);
    await context.setOffline(true);
    item.warmReload=await navigate(page,url,true);
    persist();
    await context.close();
    context=await chromium.launchPersistentContext(profile,{...args,offline:true});
    page=context.pages()[0] || await context.newPage();
    const failures=[];
    page.on('requestfailed',r=>failures.push({path:new URL(r.url()).pathname,error:r.failure()?.errorText}));
    item.cold=await navigate(page,url);
    item.failures=failures;
    persist();
    if(!item.cold.error) item.coldSW=await serviceWorker(page);
  } catch(e) {
    item.harnessError=e.message.split('\n')[0].replaceAll(password,'[redacted]');
  } finally {
    if(context) await context.close();
    assert.equal(path.dirname(fs.realpathSync(profile)),parent);
    assert(path.basename(profile).startsWith('nu-shell-'));
    fs.rmSync(profile,{recursive:true,maxRetries:4,retryDelay:250});
    persist();
  }
}
(async()=>{
  for(const flavor of ['installed','bundled']) for(const pathname of ['/','/index.html']) await test(flavor,pathname);
  process.exitCode=Number(evidence.tests.some(t=>t.harnessError || !t.warmReload?.workspace || !t.cold?.workspace));
})().catch(()=>{persist();process.exitCode=1;});
