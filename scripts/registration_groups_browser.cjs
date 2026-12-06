/* Real bounded classification UI checks; no route interception or registration POST. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {execFileSync} = require('node:child_process');
const {chromium} = require(path.join(process.env.NU_BROWSER_TOOLS, 'node_modules/playwright'));

const visibleOptions = select => select.locator('option').evaluateAll(nodes =>
  nodes.slice(1).map(node => ({code:node.value,name:node.textContent})));
const previousIncomeCodes = ['Band A','SYNTHETIC','SYNTH_TEST_ONLY'];
const selfReportedIncomeCodes = ['B40','M40','T20'];

async function main() {
  const empty = process.argv.includes('--empty');
  const base = process.env.NU_BROWSER_URL;
  const sha = process.env.NU_BROWSER_SOURCE_SHA;
  assert.match(sha, /^[0-9a-f]{40}$/);
  assert.equal(execFileSync('git',['rev-parse','HEAD'],{cwd:path.resolve(__dirname,'..'),encoding:'utf8'}).trim(),sha);
  const report = {schema:'nu.registration-groups-browser/1',status:'FAIL',source_sha:sha,
    helper_sha256:crypto.createHash('sha256').update(fs.readFileSync(__filename)).digest('hex'),
    empty_database_options:empty,checks:[],registration_posts:0};
  const output = path.join(process.env.NU_CI_OUTPUT, `registration-groups-${empty?'empty':'configured'}.json`);
  const browser = await chromium.launch({headless:true});
  try {
    for (const width of [1280,390]) {
      const context = await browser.newContext({viewport:{width,height:900}});
      try {
        const api = await context.request.get(new URL('/api/v1/registration-options',base).href);
        assert.equal(api.status(),200);
        const options = await api.json();
        assert.equal(options.age_groups.length === 0,empty);
        if (!empty) {
          assert.deepEqual(options.age_groups.find(row => row.code === '18_29'),{code:'18_29',name:'Synthetic 18–29'});
          for (const code of previousIncomeCodes)
            assert.deepEqual(options.income_bands.find(row => row.code === code),{code,name:'Synthetic income fixture'});
          for (const code of selfReportedIncomeCodes)
            assert.deepEqual(options.income_bands.find(row => row.code === code),{code,name:code});
        }
        const events = await context.request.get(new URL('/api/v1/events',base).href);
        assert.equal(events.status(),200);
        const selected = (await events.json()).data.find(row=>row.status.toLowerCase()==='active');
        assert(selected,'Disposable synthetic event required');
        const page = await context.newPage();
        page.on('request', request=>{if(request.method()==='POST' && /registrations|applications/.test(new URL(request.url()).pathname))report.registration_posts++;});
        await page.goto(new URL(`?view=apply&event=${selected.public_id}`,base).href,{waitUntil:'networkidle'});
        await page.getByRole('button',{name:'Continue as guest',exact:true}).click();
        for (const language of ['en','ms']) {
          if(language==='ms') {
            await page.locator('.language-button').click();
            await page.locator('button[lang=ms]').click();
          }
          const age = page.locator('select[name=age_group_code]');
          const income = page.locator('select[name=income_band_code]');
          await age.waitFor();
          assert.equal(await age.getAttribute('aria-label'),language==='en'?'Age group':'Kumpulan umur');
          assert.equal(await income.getAttribute('aria-label'),language==='en'?'Income group (optional)':'Kumpulan pendapatan (pilihan)');
          assert.equal(await age.evaluate(node=>node.required),true);
          assert.equal(await income.evaluate(node=>node.required),false);
          assert.equal(await page.locator('[name=date_of_birth]').count(),0);
          for (const [name,value] of Object.entries({first_name:'Synthetic',last_name:'Browser',phone:'TEST',national_id:'SYNTHETIC-OPTIONS-ONLY'}))
            await page.locator(`input[name=${name}]`).fill(value);
          await page.locator('input[name=gender][value=female]').check();
          await age.selectOption('');
          assert.equal(await age.evaluate(node=>node.form.checkValidity()),false);
          if(empty) {
            await page.getByText(language==='en'?'Options have not been configured.':'Pilihan belum ditetapkan.',{exact:true}).first().waitFor();
            assert.equal(await age.locator('option').count(),1);
            await page.getByRole('button',{name:language==='en'?'Submit application':'Hantar permohonan',exact:true}).click();
          } else {
            await age.locator('option:not([value=""])').first().waitFor({state:'attached'});
            const expectedAges = options.age_groups.map(row =>
              row.code === '18_29'
                ? {...row,name:language === 'en' ? '18–29 years' : '18–29 tahun'} : row);
            assert.deepEqual(await visibleOptions(age),expectedAges);
            await age.selectOption('18_29');
            await income.selectOption('');
            assert.equal(await age.evaluate(node=>node.form.checkValidity()),true);
            assert.deepEqual(await visibleOptions(income),selfReportedIncomeCodes.map(code => ({code,name:code})));
            for (const code of selfReportedIncomeCodes) {
              await income.selectOption(code);
              assert.equal(await income.inputValue(),code);
            }
            await income.selectOption('');
          }
          assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),true);
          await page.screenshot({path:path.join(process.env.NU_CI_OUTPUT,`registration-groups-${empty?'empty':'configured'}-${language}-${width}.png`)});
          report.checks.push({language,width,required_age:true,optional_income:true,no_dob:true,server_options:true,empty_blocks:empty});
        }
      } finally { await context.close(); }
    }
    assert.equal(report.registration_posts,0,'Classification inspection must not submit an application');
    report.status='PASS';
  } finally {
    fs.writeFileSync(output,JSON.stringify(report,null,2)+'\n');
    await browser.close();
  }
}
main().catch(error=>{console.error(error.name+': '+error.message);process.exitCode=1;});
