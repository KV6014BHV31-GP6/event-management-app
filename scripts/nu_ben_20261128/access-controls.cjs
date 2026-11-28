// Normal identity, account-free receipt, and bounded local storage compatibility checks.
const fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict');
const {chromium}=require('E:/NU_ROSE_RELEASE_20261118/runtime-rose-20261118/browser-tools/node_modules/playwright');
const [test,out,ref]=process.argv.slice(2);
const base='http://127.0.0.1:8758';
const url=base+'/?view=offline&event='+ref;
const runtime=process.env.NU_EVAL_RUN;
const secret=JSON.parse(fs.readFileSync(path.join(runtime,'private/fixtures.json'))).seed;
const data={source_sha:JSON.parse(fs.readFileSync(path.join(runtime,'runtime.json'))).source_sha,test,ref,observations:[]};
const save=()=>fs.writeFileSync(path.join(out,'access.json'),JSON.stringify(data,null,2));
const record=(label,details={})=>{data.observations.push({label,...details});save();};
const button=(page,name)=>page.getByRole('button',{name,exact:true});
async function saveSample(page){
  const form=page.locator('form').filter({has:page.locator('input[name=national_id]')});
  for(const [field,value] of Object.entries({first_name:'Local',last_name:'Compatibility',national_id:'SYNTH-'+ref,phone:'TEST'}))
    await form.locator('[name='+field+']').fill(value);
  await form.locator('[name=gender]').selectOption('female');
  await form.locator('[name=age_group_code]').selectOption('18_29');
  await form.locator('input[type=file]').setInputFiles(path.resolve(out,'Sample-B.png'));
  await form.getByRole('checkbox').check();
  await button(form,'Save draft on this device').click();
  return page.getByText(/Reference ending/).innerText();
}
async function login(page,user){
  await page.goto(base+'/?view=login');
  await page.getByLabel('Username',{exact:true}).fill(user);
  await page.getByLabel('Password',{exact:true}).fill(secret);
  const verified=page.waitForResponse(r=>r.url()===base+'/api/v1/users/me' && r.status()===200);
  await button(page,'Log in').click();
  assert.equal((await (await verified).json()).username,user);
  await page.getByLabel('Password',{exact:true}).waitFor({state:'detached'});
}
async function guest(page){
  await page.goto(base);
  await page.getByRole('link',{name:'My registrations',exact:true}).click();
  await page.getByLabel('Registration reference',{exact:true}).fill(ref);
  await page.getByLabel('Phone',{exact:true}).fill('0000000000');
  await button(page,'Request verification code').click();
  await button(page,'Show practice code').click();
  const status=page.getByRole('status').filter({hasText:/Verification code:\s*\d+/});
  const value=(await status.innerText()).match(/\d+/)[0];
  await page.getByLabel('Verification code',{exact:true}).fill(value);
  await button(page,'Verify code').click();
  await page.getByText('Scoped guest access granted for this registration only.',{exact:true}).waitFor();
  const result=page.waitForResponse(r=>r.url()===base+'/api/v2/operations/registrations/'+ref);
  await button(page,'Read registration').click();
  const response=await result, body=await response.json();
  assert.equal(response.status(),200);
  assert.equal(body.registration.id,ref);
  assert.equal(body.booking_state,'pending');
  await page.getByText('pending',{exact:true}).first().waitFor();
  record('Signed-out Guest recovered matching Pending receipt',{http:200,localPracticeVerification:true});
}
async function denied(page,label){
  await page.getByText('Staff access required for this workspace.',{exact:true}).waitFor();
  assert.equal(await button(page,'Unlock local synthetic drafts').count(),0);
  assert.equal(await page.getByText(/Reference ending/).count(),0);
  record(label,{draftsVisible:false,unlockOffered:false});
}
async function controls(page,context){
  await login(page,'ben_leader');
  await page.goto(url);
  await button(page,'Download selected event').click();
  await page.getByText(/Public event details downloaded and read back locally/).waitFor();
  await page.waitForFunction(()=>Boolean(navigator.serviceWorker.controller));
  const draft=await saveSample(page);
  await page.evaluate(()=>sessionStorage.removeItem('rose.offline.synthetic-tab-staff.v1'));
  await context.setOffline(true);
  await page.reload();
  await denied(page,'Retained pre-repair tab without staff reference');
  await context.setOffline(false);
  await page.reload();
  await page.getByText(draft,{exact:true}).waitFor();
  await context.setOffline(true);
  await page.reload();
  const unlock=button(page,'Unlock local synthetic drafts');
  await unlock.waitFor();
  assert(await unlock.isDisabled());
  await page.getByLabel(/I understand this unlocks/).check();
  await unlock.click();
  await page.getByText(draft,{exact:true}).waitFor();
  record('One real online restore bound reference; same existing local draft survived',{reference:draft});
  await page.clock.setFixedTime(new Date(Date.now()+8*86400000));
  await page.reload();
  await denied(page,'Client clock advanced eight days past staff reference validity');
  await page.clock.setFixedTime(new Date());
  await context.setOffline(false);
  await login(page,'ben_leader');
  await page.goto(url);
  // An unusable session value supplies a genuine rejection from the test server.
  // No identity credential is read or serialized by this check.
  await page.evaluate(()=>sessionStorage.setItem('rose.live.access-token','synthetic-invalid-session'));
  const rejection=page.waitForResponse(r=>r.url()===base+'/api/v1/users/me' && r.status()===401);
  await page.reload();
  await rejection;
  await denied(page,'Real 401 during staff restore');
  await context.setOffline(true);
  await page.reload();
  await denied(page,'Local access still locked after 401 and transport loss');
  await context.setOffline(false);
  await login(page,'ben_open');
  const staff=await context.newPage();
  await login(staff,'ben_leader');
  await staff.goto(url);
  await page.goto(url);
  await denied(page,'Participant in tab sharing staff local metadata');
  await context.setOffline(true);
  await page.reload();
  await denied(page,'Offline Participant cannot borrow staff identity');
  await context.setOffline(false);
  await staff.reload();
  await button(staff,'Log out').click();
  await staff.goto(url);
  await context.setOffline(true);
  await staff.reload();
  await denied(staff,'Explicit logout followed by offline reload');
}
async function revoked(page,context) {
  const [name,accountId,version,action]=process.argv.slice(5);
  assert(name==='ben_gate_'+path.basename(out).slice(-8));
  assert(['Download selected event','Manually sync selected event'].includes(action));
  await login(page,name);
  await page.goto(url);
  await button(page,'Download selected event').click();
  await page.getByText(/Public event details downloaded and read back locally/).waitFor();
  await page.waitForFunction(()=>Boolean(navigator.serviceWorker.controller));
  await context.setOffline(true);
  await saveSample(page);
  await button(page,'Queue for manual sync').click();
  await page.getByText('Pending sync',{exact:true}).waitFor();
  await page.reload();
  await page.getByLabel(/I understand this unlocks/).check();
  await button(page,'Unlock local synthetic drafts').click();
  await page.getByText('Pending sync',{exact:true}).waitFor();
  // Only the newly created managed test account for this exact attempt is disabled.
  const owner=await context.request.post(base+'/api/v1/auth/login',{data:{username:'demo_organizer',password:secret}});
  assert.equal(owner.status(),200);
  const operation=require('node:crypto').randomUUID();
  const response=await context.request.post(base+'/api/v2/operations/accounts/'+accountId+'/access',{
    headers:{Authorization:'Bearer '+(await owner.json()).access_token},
    data:{contract_version:'rose.demo-journey.v1',operation_id:operation,expected_version:Number(version),data:{enabled:false}}
  });
  assert.equal(response.status(),200);
  assert.equal((await response.json()).effects.enabled,false);
  record('Dedicated synthetic staff account disabled by its fixture owner',{operation});
  const requests=[];
  page.on('request',r=>{if(r.url().startsWith(base+'/api/'))requests.push([r.method(),new URL(r.url()).pathname])});
  await context.setOffline(false);
  await page.waitForTimeout(1000);
  assert.deepEqual(requests,[]);
  const denial=page.waitForResponse(r=>r.url()===base+'/api/v1/users/me' && r.status()===403);
  await button(page,action).click();
  await denial;
  await denied(page,'Fresh verification refused '+action);
  assert.deepEqual(requests,[['GET','/api/v1/users/me']]);
  record('Real HTTP 403 prevented downstream event, upload and batch calls',{action,requests:[...requests]});
  const restore=page.waitForResponse(r=>r.url()===base+'/api/v1/users/me' && r.status()===403);
  await page.reload();
  await restore;
  await denied(page,'Genuine HTTP 403 on next online session restore');
  await context.setOffline(true);
  await page.reload();
  await denied(page,'Offline reload after staff revocation');
}
(async()=>{
  const browser=await chromium.launch({headless:true,chromiumSandbox:true});
  try {
    const context=await browser.newContext({viewport:{width:1440,height:960}});
    const page=await context.newPage();
    page.setDefaultTimeout(9000);
    data.browser=browser.version();
    if(test==='guest') await guest(page);
    else if(test==='revoked') await revoked(page,context);
    else await controls(page,context);
    data.complete=true;
  } catch(err) {
    data.failure=err.message.split('\n')[0].replaceAll(secret,'[redacted]');
    data.location=String(err.stack).split('\n').find(s=>s.includes('access-controls.cjs:'))?.trim();
    process.exitCode=1;
  } finally {save();await browser.close();}
})();
