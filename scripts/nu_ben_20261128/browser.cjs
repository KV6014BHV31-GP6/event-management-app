// Real Chromium, real product pages. Only the explicit T3 case discards an ACK.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {spawn} = require('node:child_process');
const assert = require('node:assert/strict');
const {chromium} = require('E:/NU_ROSE_RELEASE_20261118/runtime-rose-20261118/browser-tools/node_modules/playwright');
const [mode,out,event] = process.argv.slice(2);
const base = 'http://127.0.0.1:8758';
const work = process.env.NU_EVAL_RUN || path.dirname(out);
let disposableProfile;
const secret = JSON.parse(fs.readFileSync(path.join(work,'private','fixtures.json'))).seed;
const bytes = fs.readFileSync(path.join(out,'Sample-B.png'));
const hash = data => crypto.createHash('sha256').update(data).digest('hex');
const report = {mode,event,source_sha:JSON.parse(fs.readFileSync(path.join(work,'runtime.json'))).source_sha,
  device:'Windows desktop Chromium automation',physical_iphone:'NOT_RUN',observations:[]};
const sleep = ms => new Promise(resolve => setTimeout(resolve,ms));
function mark(action,facts={}) {
  report.observations.push({at:new Date().toISOString(),action,...facts});
  fs.writeFileSync(path.join(out,'browser.json'),JSON.stringify(report,null,2));
}
const executablePath = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const options = {headless:true, executablePath};
// The named baseline retains the previously recorded Playwright defaults.
if (mode !== 'offline') options.chromiumSandbox = true;
if (mode === 'offline_bundled') delete options.executablePath;
let context, browser;
const button = (page,name) => page.getByRole('button',{name,exact:true});
const formSelect = (page,label) => page.locator('label').filter({hasText:new RegExp('^'+label)}).locator('select');
async function login(page,username) {
  await page.goto(base+'/?view=login');
  await page.getByLabel('Username',{exact:true}).fill(username);
  await page.getByLabel('Password',{exact:true}).fill(secret);
  const response=page.waitForResponse(r=>r.url()===base+'/api/v1/auth/login' && r.request().method()==='POST');
  await button(page,'Log in').click();
  assert.equal((await response).status(),200);
  await page.getByLabel('Password',{exact:true}).waitFor({state:'detached'});
  assert.equal(await page.locator('input[type=password]').count(),0);
}
async function capture(locator,file) {
  await locator.screenshot({path:path.join(out,file)});
}
async function navigation(page) {
  const toggle=button(page,'Open navigation');
  const open=await toggle.isVisible() && await toggle.getAttribute('aria-expanded')!=='true';
  if(open)await toggle.click();
  const menu=page.getByRole('navigation',{name:'Main navigation',exact:true});
  await menu.waitFor();
  const links=await menu.getByRole('link').evaluateAll(elements=>elements.map(a=>a.getAttribute('aria-label')));
  if(open){
    const shade=button(page,'Close navigation');
    const box=await shade.boundingBox();
    await shade.click({position:{x:Math.floor(box.width)-4,y:Math.floor(box.height/2)}});
  }
  return links;
}
async function recordPicker(page,picker,change) {
  // Real viewport frames of the file picker, excluding the surrounding identity form.
  await picker.scrollIntoViewIfNeeded();
  const viewport=page.viewportSize();
  const ffmpeg=path.join(process.env.LOCALAPPDATA,'ms-playwright/ffmpeg-1011/ffmpeg-win64.exe');
  const child=spawn(ffmpeg,['-loglevel','error','-f','image2pipe','-r','4','-c:v','mjpeg','-i','pipe:0',
    '-an','-c:v','vp8','-b:v','800k','-deadline','realtime',path.join(out,'picker.webm')],
    {windowsHide:true,stdio:['pipe','ignore','ignore']});
  const done=new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',resolve)});
  try {
    for(let i=0;i<12;i++){
      if(i===5)await change();
      const image=await picker.screenshot({type:'jpeg',quality:85});
      child.stdin.write(image);
      await sleep(200);
    }
  } finally {child.stdin.end();}
  assert.equal(await done,0);
  mark('File-picker capture',{frames:12,playback_fps:4,source:'sampled live Chromium element',viewport});
}
async function application() {
  const full=mode==='browser-full';
  const actor=full?'full':'open';
  browser=await chromium.launch(options);
  const viewport={width:390,height:844};
  context=await browser.newContext({viewport});
  let page=await context.newPage();
  page.setDefaultTimeout(9000);
  report.browser=browser.version();
  report.viewport=viewport;
  await page.goto(base);
  mark('Guest navigation',{items:await navigation(page)});
  await login(page,'ben_'+actor);
  await page.goto(base+'/?view=apply&event='+event);
  const form=page.getByRole('form',{name:'Submit application',exact:true});
  await form.waitFor();
  mark('Signed-in participant opened application',{items:await navigation(page)});
  const picker=form.locator('.supporting-file-picker');
  await picker.locator('input[type=file][multiple]').setInputFiles(path.join(out,'Sample-A.png'));
  async function replace() {
    const choosing=page.waitForEvent('filechooser');
    await button(picker,'Replace file 1').click();
    await (await choosing).setFiles(path.join(out,'Sample-B.png'));
    await picker.getByText('Sample-B.png',{exact:true}).waitFor();
    assert.equal(await picker.getByText('Sample-A.png',{exact:true}).count(),0);
  }
  if(mode==='browser')await recordPicker(page,picker,replace);
  else await replace();
  await capture(picker,'selected-B.png');
  for(const [name,value] of Object.entries({'First name':'Sample','Last name':actor,'Phone':'0000000000','National ID':'NU-EVALUATION-'+actor})){
    await form.getByLabel(name,{exact:true}).fill(value);
  }
  await form.getByLabel('Age group',{exact:true}).selectOption('18_29');
  await form.getByRole('radio',{name:'Female',exact:true}).check();
  // The upload control is part of the actual flow for a user-selected file.
  const upload=button(picker,'Upload selected files');
  let fileId;
  page.on('response',async r=>{
    if(r.url()===base+'/api/v2/files' && r.request().method()==='POST' && r.status()===201){
      fileId=(await r.json()).id;
    }
  });
  const consent=picker.getByRole('checkbox');
  if(await consent.count())await consent.check();
  await upload.click();
  await picker.getByText('Uploaded file',{exact:true}).waitFor();
  const applyPath='/api/v2/operations/events/'+event+'/applications';
  let receipt, postCount=0;
  page.on('request',r=>{if(r.url()===base+applyPath && r.method()==='POST')postCount++});
  if(mode==='lost-ack'){
    await page.route(base+applyPath,async route=>{
      const res=await route.fetch({maxRetries:0,maxRedirects:0});
      assert.equal(res.status(),200);
      receipt=await res.json();
      mark('Product server returned committed receipt before client response loss',{operation:receipt.operation_id,registration:receipt.resource_id});
      await route.abort('failed');
    });
  }
  mark('Submit once');
  if(mode!=='lost-ack'){
    const [response]=await Promise.all([
      page.waitForResponse(r=>r.url()===base+applyPath && r.request().method()==='POST'),
      button(form,'Submit application').click()
    ]);
    assert.equal(response.status(),200);
    receipt=await response.json();
    const dialog=page.getByRole('dialog');
    await dialog.getByText(receipt.resource_id,{exact:true}).waitFor();
    await capture(dialog,'pending.png');
  } else {
    await button(form,'Submit application').click();
    const reconcile=button(page,'Reconcile');
    await reconcile.waitFor();
    const read=page.waitForResponse(r=>r.url().endsWith('/receipts/'+receipt.operation_id) && r.request().method()==='GET');
    await reconcile.click();
    const recovered=await read;
    assert.equal(recovered.status(),200);
    assert.deepEqual(await recovered.json(),receipt);
    mark('Browser reconciled original receipt by GET after lost response',{post_count:postCount,receipt_get:200});
  }
  assert.equal(receipt.effects.status,'pending');
  assert.equal(postCount,1);
  assert(fileId);
  report.file=fileId;
  report.registration=receipt.resource_id;
  mark('Pending reference bound to browser submission',{operation:receipt.operation_id,file:fileId});
  if(mode==='lost-ack')return;
  const memberPage=page;
  const owner=await browser.newContext({viewport:{width:1440,height:960}});
  page=await owner.newPage();
  page.setDefaultTimeout(9000);
  await login(page,'demo_organizer');
  await page.goto(base+'/?view=manage');
  const row=page.locator('article.registration-row').filter({hasText:report.registration});
  await row.waitFor();
  await button(row,'View').click();
  // The reference in the list row itself does not prove the detail has opened.
  const ref=page.getByText(report.registration,{exact:true}).and(page.locator('dd, [role=dialog] *, main dl *')).first();
  await ref.waitFor();
  const box=await ref.boundingBox();
  mark('Organizer View after selecting matching row',{rows:await page.locator('article.registration-row').count(),
    ref_in_viewport:!!box && box.y>=0 && box.y+box.height<=960,reference:report.registration,
    focus_in_detail:await ref.evaluate(el=>el.closest('section, [role=dialog]')?.contains(document.activeElement)),
    reference_y:box?.y,route:new URL(page.url()).searchParams.get('view')});
  await page.goto(base+'/?view=operations&registration='+report.registration);
  await button(page,'Preview Sample-B.png').click();
  const modal=page.getByRole('dialog',{name:'Sample-B.png',exact:true});
  const decoded=modal.getByRole('img',{name:'Sample-B.png'});
  await decoded.waitFor();
  assert(await decoded.evaluate(img=>img.decode().then(()=>img.naturalWidth===240)));
  const downloading=page.waitForEvent('download');
  await modal.getByRole('link',{name:'Download',exact:true}).click();
  const copy=await (await downloading).path();
  assert.equal(hash(fs.readFileSync(copy)),hash(bytes));
  await capture(modal,'organizer-sample-B.png');
  await page.keyboard.press('Escape');
  const review=page.getByRole('form',{name:'Review application',exact:true});
  await review.locator('select').selectOption('approve');
  await review.getByLabel('Review reason').fill('Eligible synthetic case');
  const decision=page.waitForResponse(r=>r.url().endsWith('/registrations/'+report.registration+'/review') && r.request().method()==='POST');
  await button(review,'Review application').click();
  const res=await decision;
  assert.equal(res.status(),200);
  const decisionId=(await res.json()).operation_id;
  await page.reload();
  const state=page.getByText(full?'waitlisted':'confirmed',{exact:true}).first();
  await state.waitFor();
  await capture(state.locator('..'),'booking-state.png');
  await memberPage.goto(base+'/?view=registrations');
  await memberPage.reload();
  const own=memberPage.locator('article.registration-row').filter({hasText:report.registration});
  await own.getByText(full?'Waiting':'Approved',{exact:true}).waitFor();
  await capture(own,'own-after-reload.png');
  mark('Owner reviewed matching bytes; participant read own status after reload',{sha256:hash(bytes),
    decision:decisionId,booking:full?'waitlisted':'confirmed',owner_viewport:[1440,960]});
  await owner.close();
}

async function localIds(page){
  return page.evaluate(async()=>{
    const db=await new Promise((ok,bad)=>{const r=indexedDB.open('rose-demo-synthetic-offline-v1');r.onsuccess=()=>ok(r.result);r.onerror=bad;});
    try {
      return await new Promise((ok,bad)=>{const r=db.transaction('drafts').objectStore('drafts').getAll();
        r.onsuccess=()=>ok(r.result.map(d=>({id:d.client_submission_id,state:d.state,event:d.event_public_id})));r.onerror=bad;});
    } finally {db.close();}
  });
}
async function offline() {
  const shortProfile=process.env.NU_OFFLINE_SHORT_PROFILE==='1';
  const cacheBarrier=process.env.NU_OFFLINE_CACHE_READ==='1';
  const profile=shortProfile ? path.resolve(out,'../..','p-'+path.basename(out).slice(-8)) : path.resolve(out,'ephemeral-profile');
  assert(!fs.existsSync(profile));
  disposableProfile=profile;
  const launch=(offline=false)=>chromium.launchPersistentContext(profile,{...options,offline,viewport:{width:1024,height:880}});
  context=await launch();
  report.browser=context.browser().version();
  const url=base+'/?view=offline&event='+event;
  let page=await context.newPage();
  page.setDefaultTimeout(9000);
  await login(page,'ben_leader');
  await page.goto(url);
  mark('Leader opened offline workspace');
  await button(page,'Load available events').click();
  await formSelect(page,'Online event').selectOption(event);
  await button(page,'Download selected event').click();
  await formSelect(page,'Downloaded event').selectOption(event);
  await page.waitForFunction(async()=>Boolean(navigator.serviceWorker.controller && (await navigator.serviceWorker.getRegistration())?.active),{},{timeout:8000});
  if(cacheBarrier) {
    const entries=await page.evaluate(async()=>{
      const result=[];
      for (const name of await caches.keys()) {
        const cache=await caches.open(name);
        for (const request of await cache.keys()) {
          const response=await cache.match(request);
          const digest=await crypto.subtle.digest('SHA-256',await response.arrayBuffer());
          result.push({path:new URL(request.url).pathname,name,sha256:Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('')});
        }
      }
      return result;
    });
    mark('Pre-disconnect cache readback',{entries});
  }
  // Offline capture and cold launch both use Chromium's actual disconnected network.
  await context.setOffline(true);
  const localFileInputs=await page.locator('input[type=file]').count();
  report.offline_file_inputs=localFileInputs;
  mark('Assigned leader downloaded event; device disconnected',{offline_file_inputs:localFileInputs,items:await navigation(page)});
  for(const [name,value] of Object.entries({'First name':'Local','Last name':'Sample','Phone':'0000000000','National ID':'NU-LOCAL-'+event})){
    await page.getByLabel(name,{exact:true}).fill(value);
  }
  await formSelect(page,'Gender').selectOption('female');
  await formSelect(page,'Age group').selectOption('18_29');
  if(localFileInputs){
    const picker=page.locator('input[type=file]:visible').first();
    await picker.setInputFiles(path.join(out,'Sample-B.png'));
  }
  await page.getByLabel('I confirm every value is synthetic test data.',{exact:true}).check();
  await button(page,'Save draft on this device').click();
  await button(page,'Queue for manual sync').click();
  await page.getByText('Draft added to the local pending queue. Nothing has been sent.',{exact:true}).waitFor();
  const before=await localIds(page);
  assert.equal(before.length,1);
  assert.equal(before[0].state,'pending_sync');
  mark('Disconnected draft queued',{before});
  report.launch={browser:options.executablePath?'installed':'bundled',sandbox:options.chromiumSandbox??'historical default',
    offlineAtRelaunch:true,cacheReadBarrier:cacheBarrier,profilePathLength:profile.length,shortProfile,viewport:[1024,880],newPage:true};
  await context.close();
  context=await launch(true);
  page=await context.newPage();
  page.setDefaultTimeout(9000);
  const traffic=[];
  page.on('requestfailed',r=>traffic.push({path:new URL(r.url()).pathname,main:r.isNavigationRequest(),error:r.failure()?.errorText}));
  page.on('response',r=>{if(r.request().isNavigationRequest())traffic.push({path:new URL(r.url()).pathname,status:r.status(),worker:r.fromServiceWorker()})});
  report.disconnected_cold_launch=true;
  try {
    await page.goto(url);
  } catch(error) {
    report.disconnected_cold_launch=false;
    const diagnostics={traffic,workers:context.serviceWorkers().map(w=>w.url()),profile:path.relative(out,profile),onlineFallback:false};
    try {
      const devtools=await context.newCDPSession(page);
      const {caches}=await devtools.send('CacheStorage.requestCacheNames',{securityOrigin:base});
      diagnostics.caches=[];
      for(const cache of caches){
        const {cacheDataEntries}=await devtools.send('CacheStorage.requestEntries',{cacheId:cache.cacheId,skipCount:0,pageSize:50});
        diagnostics.caches.push({name:cache.cacheName,entries:cacheDataEntries.map(e=>({path:new URL(e.requestURL).pathname,status:e.responseStatus}))});
      }
    } catch(err) {diagnostics.inspectionError=err.message.split('\n')[0];}
    mark('Cold navigation failed before application recovery',diagnostics);
    throw error;
  }
  mark('Disconnected main navigation', {traffic});
  const unlock=button(page,'Unlock local synthetic drafts');
  await page.locator('button').filter({hasText:/Unlock local synthetic drafts|Save draft on this device/}).first().waitFor();
  if(await unlock.count()){
    await page.getByLabel('I understand this unlocks unencrypted synthetic local data only.',{exact:true}).check();
    await unlock.click();
  }
  await page.getByRole('heading',{name:'Local synthetic draft 1',exact:true}).waitFor();
  const after=await localIds(page);
  assert.deepEqual(after,before);
  await capture(page.getByRole('heading',{name:'Local synthetic draft 1'}).locator('..'),'cold-draft.png');
  const posts=[];
  page.on('request',r=>{if(r.method()==='POST' && r.url().startsWith(base+'/api/'))posts.push(new URL(r.url()).pathname)});
  await context.setOffline(false);
  await page.waitForLoadState('networkidle');
  await sleep(700);
  assert.equal(posts.length,0);
  mark('Persisted draft after process restart and manual reconnect',{after,automatic_posts:posts.length,
    shell_opened_disconnected:report.disconnected_cold_launch});
  await login(page,'ben_leader');
  await page.goto(url);
  await formSelect(page,'Downloaded event').selectOption(event);
  const tools=page.locator('details.demo-tools');
  if(!await tools.evaluate(d=>d.open))await tools.locator('summary').click();
  await button(page,'Lose next sync acknowledgement').click();
  const pathBatch='/api/v2/events/'+event+'/offline-batches';
  const posting=page.waitForResponse(r=>r.url()===base+pathBatch && r.request().method()==='POST');
  await button(page,'Manually sync selected event').click();
  const response=await posting;
  assert.equal(response.status(),200);
  const saved=await response.json();
  await page.getByText('Saved batch needs reconciliation',{exact:true}).waitFor();
  const reading=page.waitForResponse(r=>r.url()===base+pathBatch+'/'+saved.batch_id && r.request().method()==='GET');
  await button(page,'Reconcile saved batch').click();
  const recovered=await reading;
  assert.deepEqual(await recovered.json(),saved);
  assert.equal(posts.filter(p=>p===pathBatch).length,1);
  assert.equal(saved.items[0].client_submission_id,before[0].id);
  assert.equal(saved.items[0].outcome,'accepted');
  report.registration=saved.items[0].registration_id;
  mark('Manual batch committed; lost ACK recovered with original receipt GET',{batch:saved.batch_id,
    submission:before[0].id,batch_posts:1,receipt_status:recovered.status(),offline_file_selected:!!localFileInputs});
}

async function peerDetail(viewport) {
  const rid=process.argv[5];
  assert(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(rid));
  context=await browser.newContext({viewport});
  const page=await context.newPage();
  page.setDefaultTimeout(9000);
  report.browser=browser.version();
  report.registration=rid;
  await login(page,'demo_organizer');
  await page.goto(base+'/?view=manage');
  const row=page.locator('article.registration-row').filter({hasText:rid});
  const view=button(row,'View');
  await view.scrollIntoViewIfNeeded();
  const listCount=await page.locator('article.registration-row').count();
  assert(listCount>=2);
  const mask=[page.getByText('demo_organizer',{exact:true})];
  await page.screenshot({path:path.join(out,viewport.width+'-before-view.png'),mask});
  await view.click();
  const ref=page.getByText(rid,{exact:true}).and(page.locator('dd, [role=dialog] *, main dl *')).first();
  await ref.waitFor();
  const box=await ref.boundingBox();
  mark('Organizer View without manual scroll',{rows_before:listCount,rows:await page.locator('article.registration-row').count(),
    reference:rid,viewport,reference_y:box?.y,ref_in_viewport:!!box && box.y>=0 && box.y+box.height<=viewport.height,
    focus_in_detail:await ref.evaluate(el=>el.closest('section, [role=dialog]')?.contains(document.activeElement))});
  await page.screenshot({path:path.join(out,viewport.width+'-after-view-no-scroll.png'),mask});
  assert(box && box.y>=0 && box.y+box.height<=viewport.height);
  assert(await page.locator('.record-detail').evaluate(el=>el.contains(document.activeElement)));
  await button(page,'Preview Sample-B.png').click();
  const dialog=page.getByRole('dialog',{name:'Sample-B.png',exact:true});
  const download=page.waitForEvent('download');
  await dialog.getByRole('link',{name:'Download',exact:true}).click();
  assert.equal(hash(fs.readFileSync(await (await download).path())),hash(bytes));
  await page.keyboard.press('Escape');
  await button(page,'Back to applications').click();
  await view.waitFor();
  await page.waitForFunction(id=>document.activeElement?.dataset.viewRegistration===id,rid);
  mark('Matched document bytes; Back restored the matching View button',{rows_before:listCount,viewport,sha256:hash(bytes),restored_focus:true});
  await context.close();
  context=undefined;
}

async function staffCheckin() {
  const rid=process.argv[5];
  browser=await chromium.launch(options);
  context=await browser.newContext();
  const page=await context.newPage();
  page.setDefaultTimeout(9000);
  report.browser=browser.version();
  await login(page,'ben_leader');
  await page.goto(base+'/?view=operations&event='+event);
  const roster=button(page,'Load approved roster');
  await button(page,'Check in').click();
  await roster.click();
  await page.getByLabel('Find approved participant').fill(rid);
  await button(page,'Save check-in on this device').click();
  await page.getByText('Attendance action saved locally. Arrival is not yet confirmed.',{exact:true}).waitFor();
  await button(page,'Send saved check-ins').click();
  await page.getByText(/Arrival confirmed by server/).first().waitFor();
  mark('Assigned leader searched approved roster and manually synced arrival',{registration:rid,event});
}

async function incomeUI() {
  const [band,missing]=process.argv.slice(5);
  browser=await chromium.launch(options);
  context=await browser.newContext({viewport:{width:390,height:844}});
  const page=await context.newPage();
  page.setDefaultTimeout(8000);
  report.browser=browser.version();
  for(const actor of ['guest','ben_open']){
    if(actor!=='guest')await login(page,actor);
    await page.goto(base+'/?view=offline');
    await page.getByText('Staff access required for this workspace.',{exact:true}).waitFor();
    const menu=await navigation(page);
    assert(!menu.includes('Offline drafts') && menu.includes('My registrations'));
    assert.equal(await button(page,'Save draft on this device').count(),0);
    mark('Offline menu and direct page gated; status entry visible',{actor,menu});
  }
  await page.goto(base+'/?view=event&event='+event);
  const share=page.locator('.event-share');
  await share.getByRole('heading',{name:'Share this event'}).waitFor();
  const link=new URL(await share.getByLabel('Local demo link').inputValue());
  assert.equal(link.searchParams.get('event'),event);
  await button(share,'Copy demo link').click();
  const feedback=await share.getByRole('status').innerText();
  assert(/copied|Copy is unavailable/.test(feedback));
  mark('Share panel and local event copy action',{correct_event:true,feedback});
  await page.goto(base+'/?view=registrations');
  await page.reload();
  for(const [id,expected] of [[band,'SYNTH_TEST_ONLY'],[missing,'Not provided']]){
    const row=page.locator('article.registration-row').filter({hasText:id});
    await row.getByText('Income group (optional) · '+expected,{exact:true}).waitFor();
    mark('Participant saved income after reload',{id,expected});
  }
  await context.close();
  context=await browser.newContext({viewport:{width:1440,height:960}});
  const staff=await context.newPage();
  await login(staff,'demo_organizer');
  for(const [id,expected] of [[band,'SYNTH_TEST_ONLY'],[missing,'Not provided']]){
    await staff.goto(base+'/?view=manage&registration='+id);
    const detail=staff.locator('.record-detail');
    await detail.getByText(id,{exact:true}).waitFor();
    assert.equal(await detail.locator('dt').filter({hasText:'Income group (optional)'}).locator('+ dd').innerText(),expected);
    mark('Organizer matched registration income',{id,expected});
  }
}

async function pickerErrors() {
  browser=await chromium.launch(options);
  context=await browser.newContext();
  const page=await context.newPage();
  page.setDefaultTimeout(8000);
  report.browser=browser.version();
  await login(page,'ben_open');
  await page.goto(base+'/?view=apply&event='+event);
  const picker=page.locator('.supporting-file-picker');
  const input=picker.locator('input[type=file][multiple]');
  await picker.getByText(/If the organizer asks for evidence/).waitFor();
  for(const [name,mimeType,buffer,message] of [
    ['unsupported.heic','image/heic',fs.readFileSync(path.join(__dirname,'synthetic.heic')),/HEIC and HEIF are unsupported/],
    ['large.pdf','application/pdf',Buffer.alloc(8*1024*1024+1,32),/Maximum 8 MiB/],
    ['empty.pdf','application/pdf',Buffer.alloc(0),/This file is empty/],
  ]) {
    await input.setInputFiles({name,mimeType,buffer});
    await picker.getByRole('alert').filter({hasText:message}).waitFor();
    assert.equal(await picker.locator('.file-preview').count(),0);
    mark('Picker rejected selection',{name,size:buffer.length,feedback:await picker.getByRole('alert').innerText()});
  }
  await input.setInputFiles(['png','jpg','gif','webp'].map(ext=>path.join(out,'sample.'+ext)));
  await picker.getByRole('alert').filter({hasText:'Choose no more than three files.'}).waitFor();
  await input.setInputFiles(['sample.png','sample.jpg','sample.pdf'].map(name=>path.join(out,name)));
  assert.equal(await picker.locator('.file-preview').count(),3);
  assert(await input.isDisabled());
  await picker.getByRole('img',{name:'Selected document image 1'}).evaluate(img=>img.decode());
  assert(await picker.getByRole('link',{name:'Download to view PDF'}).isVisible());
  await button(picker,'Remove file 1').click();
  assert.equal(await picker.locator('.file-preview').count(),2);
  assert(await input.isEnabled());
  mark('Four refused; three previews; image decoded, PDF link present, removal reopened picker');
}

(async()=>{
  try {
    if(mode==='income-ui')await incomeUI();
    else if(mode==='picker-errors')await pickerErrors();
    else if(mode==='staff-checkin')await staffCheckin();
    else if(mode==='peer-detail'){
      browser=await chromium.launch(options);
      for(const viewport of [{width:390,height:844},{width:1440,height:960}]) await peerDetail(viewport);
    }
    else if(['offline','offline_sandbox','offline_bundled'].includes(mode))await offline();
    else await application();
    mark('Browser assertions completed');
  } catch(err) {
    // Locator diagnostics can contain typed test credentials. Record only location.
    const location=String(err.stack).split('\n').find(line=>line.includes('browser.cjs:'));
    mark('Failure',{type:err.name,location:location?.trim(),summary:String(err.message).split('\n')[0].replaceAll(secret,'[redacted]').slice(0,160)});
    process.exitCode=1;
  } finally {
    if(context)await context.close();
    if(browser)await browser.close();
    if(disposableProfile && !process.exitCode){
      const resolved=fs.realpathSync(disposableProfile);
      const short=process.env.NU_OFFLINE_SHORT_PROFILE==='1';
      const parent=fs.realpathSync(short ? path.resolve(out,'../..') : out);
      assert.equal(path.dirname(resolved),parent);
      assert.equal(path.basename(resolved),short ? 'p-'+path.basename(out).slice(-8) : 'ephemeral-profile');
      fs.rmSync(resolved,{recursive:true,maxRetries:3,retryDelay:300});
    }
  }
})();
