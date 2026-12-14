// Local, in-memory school preview only. Start Next with NEXT_PUBLIC_SUPABASE_ENABLED=false.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import {mkdirSync} from 'node:fs';
const folder='.next/transfer-review/rollover';
mkdirSync(folder,{recursive:true});
const browser=await chromium.launch(process.env.EDGE ? {channel:'msedge'} : {});
const port=Number(process.env.PORT||3289);
try {
  for (const mobile of [false,true]) {
    const page=await browser.newPage({viewport:mobile?{width:390,height:844}:{width:1440,height:1000}});
    const errors=[];
    const requests=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(theme=>localStorage.setItem('academyos.landing-theme',theme),mobile?'dark':'light');
    await page.route('**/api/**',r=>{requests.push(r.request().url());return r.abort()});
    page.setDefaultTimeout(9000);
    await page.goto('http://127.0.0.1:'+port+'/platform/preview/school-admin#setup-academics',{timeout:90000,waitUntil:'domcontentloaded'});
    const dialog=page.getByRole('dialog',{name:'Student promotion & rollover'});
    const button=(name)=>dialog.getByRole('button',{name,exact:true});
    const input=(name)=>dialog.getByLabel(name);
    async function snapshot(name) {
      await dialog.evaluate(el=>{el.scrollTop=0});
      await dialog.screenshot({path:folder+'/'+(mobile?'mobile-':'')+name+'.png'});
      assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'No horizontal overflow');
    }
    try {
      const opener=page.getByRole('button',{name:'Student promotion & rollover'});
      await opener.waitFor({timeout:30000});
      await opener.click();
      await dialog.waitFor();
      await snapshot('planner');
      const save=button('Save preview for approval');
      assert.ok(await save.isDisabled());
      await input('Current class').selectOption('6a');
      await input('Whole class').selectOption('retain');
      await button('Set for all 1').click();
      assert.equal(await input('Outcome for Aarav Mehta').inputValue(),'retain');
      await input('Current class').selectOption('');
      await input('Outcome for Aarav Mehta').selectOption('transfer');
      assert.equal(await input('Next class for Aarav Mehta').inputValue(),'sample-6b');
      await input('Find a student').fill('Diya');
      assert.equal(await dialog.locator('.ro-row').count(),1);
      await input('Outcome for Diya Rao').selectOption('graduate');
      await input('Find a student').fill('');
      await input('Next class for Anika Mehta').selectOption('8a');
      await save.click();
      await button('Cancel batch').click();
      await button('Confirm cancellation').click();
      await input('Next class for Anika Mehta').selectOption('8a');
      await input('Outcome for Diya Rao').selectOption('graduate');
      await save.click();
      await button('Approve & start year').click();
      await snapshot('review');
      await button('Confirm and start year').click();
      await dialog.getByText('Rollover complete.',{exact:false}).waitFor();
      await dialog.locator('.ro-history button').filter({hasText:'applied'}).click();
      await dialog.getByText('Applied by Sample registrar').waitFor();
      await snapshot('history');
      await button('Back to rollover').click();
      await page.keyboard.press('Escape');
      await dialog.waitFor({state:'hidden'});
      assert.deepEqual(requests.filter(url=>url.includes('rollover')),[]);
      assert.deepEqual(errors,[]);
      console.log('PASS',mobile?'mobile':'desktop','planning, approval, cancellation, history and no real API calls');
    }catch(e){
      console.log(errors.slice(0,2), (await page.locator('body').innerText()).slice(0,950));
      await page.screenshot({path:folder+'/error.png'});
      throw e;
    }finally{await page.close()}
  }
  for (const role of ['admissions','school-office']) {
    const page=await browser.newPage({viewport:{width:1280,height:840}});
    const requests=[];
    await page.route('**/api/**',r=>{requests.push(r.request().url());return r.abort()});
    page.setDefaultTimeout(12000);
    try {
      await page.goto('http://127.0.0.1:'+port+'/platform/preview/'+role+'#student-master-register',{timeout:60000,waitUntil:'domcontentloaded'});
      await page.getByRole('button',{name:'Student promotion & rollover'}).click();
      const dialog=page.getByRole('dialog',{name:'Student promotion & rollover'});
      await dialog.getByLabel('Outcome for Diya Rao').selectOption('retain');
      await dialog.getByLabel('Next class for Anika Mehta').selectOption('8a');
      await dialog.getByLabel('Starts on').fill('2027-06-01');
      await dialog.getByRole('button',{name:'Save preview for approval'}).click();
      await dialog.getByRole('button',{name:'Approve batch'}).click();
      await dialog.getByRole('button',{name:'Confirm approval'}).click();
      await dialog.getByText('Nothing will change automatically.',{exact:false}).waitFor();
      assert.equal(await dialog.getByRole('button',{name:'Apply rollover'}).count(),0);
      await dialog.screenshot({path:folder+'/'+role+'.png'});
      assert.deepEqual(requests.filter(url=>url.includes('rollover')),[]);
      console.log('PASS',role,'future approval does not change active classes');
    }catch(e){
      console.log((await page.locator('body').innerText()).slice(0,640));
      throw e;
    }finally{await page.close()}
  }
}finally{await browser.close()}
