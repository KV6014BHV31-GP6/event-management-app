const { chromium } = require('E:/NU_ROSE_RELEASE_20261118/runtime-rose-20261118/browser-tools/node_modules/playwright');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), assert = require('node:assert/strict');
const [out,event] = process.argv.slice(2);
const runtime = process.env.NU_EVAL_RUN;
const info = {event,origin:'http://127.0.0.1:8758',user:'ben_leader',
  password:JSON.parse(fs.readFileSync(path.join(runtime,'private/fixtures.json'))).seed};
const profile = fs.mkdtempSync(path.join(os.tmpdir(),'nu-ben-browser-'));
let context, page;
const evidence = { event, stages: [], uploads: [], receiptReads: [], batchPosts: 0, batchReads: [] };
const save = () => fs.writeFileSync(path.join(out,'recovery.json'),JSON.stringify(evidence,null,2));
evidence.source = JSON.parse(fs.readFileSync(path.join(runtime,'runtime.json'))).source_sha;
async function open(offline=false) {
  context = await chromium.launchPersistentContext(profile,{headless:true,offline,chromiumSandbox:true,timeout:15000});
  page = context.pages()[0] || await context.newPage();
  page.setDefaultTimeout(9000);
  evidence.browser = context.browser().version();
}
const workspace = info.origin+'/index.html?view=offline&event='+info.event;
async function login() {
  await page.goto(info.origin+'/index.html?view=login');
  await page.locator('input[name=username]').fill(info.user);
  await page.locator('input[name=password]').fill(info.password);
  await Promise.all([page.waitForResponse(r=>r.url().includes('/me') && r.status()===200),
    page.locator('form').filter({has: page.locator('input[name=password]')}).locator('button[type=submit]').click()]);
  await page.goto(workspace);
}
async function readLocal() {
  return await page.evaluate(async () => {
    const db = await new Promise((ok,fail)=>{const r=indexedDB.open('rose-demo-synthetic-offline-v1');r.onsuccess=()=>ok(r.result);r.onerror=()=>fail(r.error)});
    const rows = store => new Promise((ok,fail)=>{const r=db.transaction(store).objectStore(store).getAll();r.onsuccess=()=>ok(r.result);r.onerror=()=>fail(r.error)});
    const [draft] = await rows('drafts'), bytes = await rows('documentBytes');
    db.close();
    return { submission:draft.client_submission_id, state:draft.state, event:draft.event_public_id,
      documents:draft.documents.map(d=>({id:d.operation_id,name:d.name,size:d.size,mime:d.mime_type,state:d.state,
        sha256:d.sha256, bytes:new TextDecoder().decode(bytes.find(r=>r.key.endsWith(d.operation_id)).bytes)})) };
  });
}
async function intercept(dropUpload,dropBatch) {
  await page.exposeFunction('observeServerReceipt',({method,id,status})=>{
    if(method==='POST'){evidence.batchPosts++;evidence.batchStatus=status;evidence.batch=id;}
    else if(method==='batchGET') evidence.batchReads.push({id,status});
    else (method==='PUT'?evidence.uploads:evidence.receiptReads).push({id,status});
  });
  await page.evaluate(({dropUpload,dropBatch})=>{
    const fetchServer=window.fetch.bind(window);
    let puts=0;
    window.fetch=async(input, options)=>{
      const response=await fetchServer(input,options);
      const path=new URL(response.url).pathname;
      const method=options?.method||'GET';
      const document=path.includes('/offline-submissions/') && path.includes('/documents/');
      const batch=method==='POST' && path.endsWith('/offline-batches');
      const batchRead=method==='GET' && path.includes('/offline-batches/');
      if(document || batch || batchRead){
        if(document && method==='PUT') puts++;
        const id=batch ? (await response.clone().json()).batch_id : path.split('/').at(-1);
        await window.observeServerReceipt({method:batchRead?'batchGET':method,id,status:response.status});
        if(response.ok && (document && method==='PUT' && dropUpload && puts===3 || batch && dropBatch)){
          await response.arrayBuffer();
          throw new TypeError('Controlled loss after actual server commit');
        }
      }
      return response;
    };
  },{dropUpload,dropBatch});
}
async function main() {
  await open(); await login();
  await page.getByRole('button',{name:'Download selected event'}).click();
  await page.getByText(/Public event details downloaded and read back locally/).waitFor();
  const form=page.locator('form').filter({has:page.locator('input[name=national_id]')});
  await form.locator('input[name=first_name]').fill('Synthetic');
  await form.locator('[name=age_group_code]').selectOption('18_29');
  await context.setOffline(true);
  for(const [name,value] of Object.entries({last_name:'Example',national_id:'BROWSER-SYNTHETIC',phone:'TEST'}))
    await form.locator('input[name='+name+']').fill(value);
  await form.locator('[name=gender]').selectOption('female');
  await form.locator('input[type=file]').setInputFiles(['A','B'].map(label=>({
    name:label+'.pdf',mimeType:'application/pdf',buffer:Buffer.from((label==='B'?'!':'%')+'PDF-1.4 Synthetic '+label)})));
  await form.getByRole('checkbox').check();
  const saveDraft=form.getByRole('button',{name:'Save draft on this device'});
  // Inject one quota rejection at the storage boundary, then use the real store.
  await page.evaluate(()=>{
    const put=IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put=function(...args) {
      if(this.name==='documentBytes') {
        IDBObjectStore.prototype.put=put;
        throw new DOMException('Controlled test quota','QuotaExceededError');
      }
      return put.apply(this,args);
    };
  });
  await saveDraft.click();
  await page.getByText(/Device storage is full/).waitFor();
  async function localCounts() {
    return page.evaluate(async()=>{
      const db=await new Promise((ok,bad)=>{const r=indexedDB.open('rose-demo-synthetic-offline-v1');r.onsuccess=()=>ok(r.result);r.onerror=()=>bad(r.error)});
      try {return await Promise.all(['drafts','documentBytes'].map(s=>new Promise((ok,bad)=>{
        const r=db.transaction(s).objectStore(s).count();r.onsuccess=()=>ok(r.result);r.onerror=()=>bad(r.error);
      })));} finally {db.close();}
    });
  }
  evidence.afterQuotaFailure=await localCounts();
  assert.deepEqual(evidence.afterQuotaFailure,[0,0]);
  await saveDraft.click();
  await page.getByRole('button',{name:'Queue for manual sync'}).click();
  await page.getByText('Pending sync',{exact:true}).waitFor();
  let before=await readLocal();
  assert.equal(before.event,info.event);
  assert.deepEqual(before.documents.map(d=>[d.name,d.size,d.mime,d.bytes]),['A','B'].map(label=>[label+'.pdf',20,'application/pdf',(label==='B'?'!':'%')+'PDF-1.4 Synthetic '+label]));
  evidence.stages.push('offline file picker and atomic device save');
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await context.close(); context=null;
  evidence.beforeRestart=before;
  await open(true);
  try {await page.goto(workspace); evidence.cold='opened offline';}
  catch (err) {
    evidence.cold=err.message.split('\n')[0];
    evidence.retainedProfile=profile;
    evidence.workers=context.serviceWorkers().map(worker=>worker.url());
    save();
    throw err;
  }
  const unlock=page.getByRole('button',{name:'Unlock local synthetic drafts'});
  await page.getByRole('heading',{name:'Offline registration drafts'}).waitFor();
  if(await page.getByText('Pending sync',{exact:true}).count()===0) {
    await page.getByLabel(/I understand this unlocks/).check();
    await unlock.click();
  }
  await page.getByText('Pending sync',{exact:true}).waitFor();
  assert.deepEqual(await readLocal(),before);
  evidence.afterRestart=await readLocal();
  evidence.stages.push('original local bytes and pending state recovered after process restart');
  const automatic=[];
  page.on('request',r=>{if(['PUT','POST'].includes(r.method()))automatic.push(new URL(r.url()).pathname)});
  await context.setOffline(false);
  await page.waitForTimeout(1200);
  evidence.automaticWrites=automatic.slice();
  assert.deepEqual(evidence.automaticWrites,[]);
  await login();
  await intercept(true,false);
  await page.getByRole('button',{name:'Sync this event',exact:true}).click();
  const rejectedId=before.documents[1].id;
  const failedPicker=page.getByLabel('Replace file B.pdf');
  await failedPicker.setInputFiles({name:'B.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4 Synthetic B')});
  await failedPicker.waitFor({state:'detached'});
  const corrected=await readLocal();
  assert.equal(corrected.submission,before.submission);
  assert.equal(corrected.documents[0].id,before.documents[0].id);
  assert.notEqual(corrected.documents[1].id,rejectedId);
  before=corrected;
  evidence.stages.push('server refused invalid B; replaced only B, retaining A and original application');
  await page.getByRole('button',{name:'Sync this event',exact:true}).click();
  await page.getByText(/Upload outcome unknown/).waitFor();
  await page.getByRole('button',{name:'Sync this event',exact:true}).waitFor();
  assert.deepEqual((await readLocal()).documents.map(d=>d.state),['uploaded','unknown']);
  assert.equal(evidence.batchPosts,0);
  evidence.stages.push('second upload committed and acknowledgement dropped');
  await context.close(); context=null;
  await open(); await login();
  const reopened=await readLocal();
  assert.equal(reopened.submission,before.submission);
  assert.deepEqual(reopened.documents.map(d=>[d.id,d.bytes,d.sha256]),before.documents.map(d=>[d.id,d.bytes,d.sha256]));
  evidence.reopenedFiles=reopened.documents.map(({id,name,size,mime,sha256})=>({id,name,size,mime,sha256}));
  evidence.stages.push('closed and reopened Chromium with same device profile');
  await intercept(false,true);
  await page.getByRole('button',{name:'Sync this event',exact:true}).click();
  await page.getByRole('button',{name:'Reconcile saved batch'}).click();
  await page.getByText(/Existing server receipt verified/).waitFor();
  assert.equal((await readLocal()).state,'synced');
  assert.equal(evidence.batchPosts,1);
  assert.equal(evidence.batchStatus,200);
  assert.deepEqual(evidence.uploads,[{id:before.documents[0].id,status:200},{id:rejectedId,status:422},{id:before.documents[1].id,status:200}]);
  assert.deepEqual(evidence.receiptReads,[{id:before.documents[1].id,status:200}]);
  assert.deepEqual(evidence.batchReads,[{id:evidence.batch,status:200}]);
  evidence.stages.push('original file receipt recovered; original batch receipt recovered');
  evidence.submission=before.submission;
  await page.locator('details.offline-data-controls summary').click();
  await page.getByRole('button',{name:'Delete all local data for this account'}).click();
  await page.getByRole('button',{name:'Confirm delete all local data'}).click();
  await page.getByText(/This account.s local data was deleted/).waitFor();
  evidence.afterLocalDelete=await localCounts();
  assert.deepEqual(evidence.afterLocalDelete,[0,0]);
}
main().catch(error=>{
  // Never serialize locators with input values or auth traffic into reports.
  evidence.failure=String(error.message).split('\n')[0].replaceAll(info.password,'[redacted]');
  evidence.location=String(error.stack).split('\n').find(line=>line.includes('offline-recovery.cjs:'))?.trim();
  process.exitCode=1;
}).finally(async()=>{
  if(context) await context.close();
  save();
  if(!process.exitCode && path.dirname(fs.realpathSync(profile))===fs.realpathSync(os.tmpdir()) && path.basename(profile).startsWith('nu-ben-browser-'))
    fs.rmSync(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200});
});
