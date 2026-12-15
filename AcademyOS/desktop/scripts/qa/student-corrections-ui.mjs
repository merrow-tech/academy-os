// Interactive sample walkthrough. No live data or credentials are needed.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {mkdirSync} from 'node:fs';

const output='.next/transfer-review/corrections';
mkdirSync(output,{recursive:true});
const browser=await chromium.launch(process.env.EDGE?{channel:'msedge'}:{});
try {
  for (const mobile of [false,true]) {
    const role=mobile?'school-office':'admissions';
    const page=await browser.newPage({viewport:mobile?{width:390,height:844}:{width:1400,height:930}});
    const errors=[],requests=[];
    page.setDefaultTimeout(12000);
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/api/**',r=>{requests.push(r.request().url());return r.abort()});
    await page.addInitScript(theme=>localStorage.setItem('academyos.landing-theme',theme),mobile?'dark':'light');
    const dialog=page.getByRole('dialog',{name:'Corrections & merges'});
    const button=name=>dialog.getByRole('button',{name,exact:typeof name==='string'});
    const click=name=>button(name).click();
    const field=label=>dialog.getByLabel(label);
    async function shot(name) {
      await dialog.evaluate(d=>{d.scrollTop=0});
      assert.ok(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth+1),'No horizontal overflow');
      await dialog.screenshot({path:output+'/'+role+'-'+name+'.png'});
    }
    try {
      await page.goto('http://127.0.0.1:'+Number(process.env.PORT||3289)+'/platform/preview/'+role+'#student-master-register',
        {waitUntil:'domcontentloaded',timeout:85000});
      await page.getByRole('button',{name:'Corrections & merges'}).click();
      await button('Pending (2)').waitFor();
      await shot('queue');
      await click(/Aarav Mehta/);
      await shot('identity');
      await click('Approve correction');
      await click('Confirm approval');
      await dialog.getByText('Approved. The register has been updated.').waitFor();
      await click('Pending (1)');
      await click(/Diya Rao/);
      await dialog.getByText(/Included if approved.*2 document versions, 1 identifier/).waitFor();
      await shot('comparison');
      if(mobile) {
        await click('Decline');
        assert.ok(await button('Confirm decline').isDisabled());
        await field('Reason for declining').fill('Please confirm the original admission form.');
        await click('Confirm decline');
        await dialog.getByText('Declined. The register is unchanged.').waitFor();
      } else {
        await click('Approve merge');
        await click('Confirm approval');
        await dialog.getByText('Approved. The register has been updated.').waitFor();
      }
      await click(/Diya Rao/);
      await shot('history');
      await click('Back to requests');
      await click('New request');
      await click(/GF-002/);
      if(mobile) {
        await click('Merge duplicate');
        await click(/GF-005/);
      } else {
        await field('Student name').fill('Anika M. Mehta');
        await field('Date of birth').fill('2014-04-09');
        await field('Admission number').fill('GF-012');
      }
      assert.ok(await button('Send for review').isDisabled());
      await field('Reason for request').fill('Verified against the original admission form.');
      await shot('request');
      await click('Send for review');
      await dialog.getByText('Request sent for review. The register is unchanged.').waitFor();
      await click(/Your request/);
      await dialog.getByText(/review your own request/).waitFor();
      assert.equal(await button(/Approve|Decline/).count(),0);
      await page.keyboard.press('Escape');
      await dialog.waitFor({state:'hidden'});
      assert.deepEqual(requests.filter(url=>url.includes('student-register')),[]);
      assert.deepEqual(errors,[]);
      console.log('PASS',role,'review, comparison, history, proposals, mandatory reasons, self-review blocked, sample isolation');
    } catch(error) {
      console.log(await dialog.count()? (await dialog.innerText()).slice(-700) : (await page.locator('body').innerText()).slice(0,350),errors);
      await page.screenshot({path:output+'/error.png'});
      throw error;
    } finally {await page.close()}
  }
} finally {await browser.close()}
