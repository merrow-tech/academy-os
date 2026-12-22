// Local role previews only. No connection to real schools.
import assert from 'node:assert/strict';
import {mkdirSync} from 'node:fs';
import {chromium} from 'playwright';

const origin='http://127.0.0.1:'+Number(process.env.PORT||3292);
const folder='.next/academic-publications-review';
mkdirSync(folder,{recursive:true});
const browser=await chromium.launch({channel:'msedge'});
try{
  for(const mobile of [false,true]){
    const page=await browser.newPage({viewport:mobile?{width:375,height:812}:{width:1440,height:1000},serviceWorkers:'block'});
    page.setDefaultTimeout(12000);
    const errors=[],requests=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.route('**/*',route=>{
      const request=route.request(),url=new URL(request.url());
      if(url.origin!==origin)return route.abort();
      if(request.method()!=='GET'||(url.pathname.startsWith('/api/')&&url.pathname!=='/api/version')){
        requests.push([request.method(),url.pathname]);return route.abort();
      }
      return route.continue();
    });
    await page.addInitScript(theme=>localStorage.setItem('academyos.landing-theme',theme),mobile?'dark':'light');
    const panel=page.locator('#academic-publications .yp-panel');
    const go=slug=>page.goto(origin+'/platform/preview/'+slug,{timeout:90000,waitUntil:'load'});
    const btn=(name,scope=panel)=>scope.getByRole('button',{name,exact:true});
    const click=(name,scope)=>btn(name,scope).click();
    const field=name=>panel.getByLabel(name,{exact:true});
    const path=name=>folder+'/'+(mobile?'mobile-':'desktop-')+name+'.png';
    const screenshot=async name=>{
      await page.evaluate(()=>document.fonts.ready);
      await panel.scrollIntoViewIfNeeded();
      const box=await panel.evaluate(node=>[node.scrollWidth,node.clientWidth,document.documentElement.scrollWidth,innerWidth]);
      assert.ok(box[0]<=box[1]+1&&box[2]<=box[3]+1,name+' must fit '+box.join(','));
      await page.screenshot({path:path(name),animations:'disabled'});
    };
    try{
      await go('school-admin#setup-academic-publications');
      await btn('Clone year').waitFor({timeout:30000});
      assert.equal(await btn('Publish calendar').count(),0);
      await screenshot('start');
      await click('Clone year');
      assert.equal(await field('First day').inputValue(),'2027-06-01');
      await field('First day').fill('2026-09-01');
      await click('Prepare draft');
      await panel.getByRole('alert').waitFor();
      await field('First day').fill('2027-06-01');
      await screenshot('clone');
      await click('Prepare draft');
      await btn('Save draft').waitFor();
      await screenshot('editor');
      await click('Add holiday');
      await panel.getByPlaceholder('e.g. Founders’ Day').fill('Founders Day');
      await panel.locator('.academic-holiday-fields input[type=date]').fill('2027-11-03');
      await click('Add holiday');
      await click('Save draft');
      await btn('Edit draft').waitFor();
      const table=panel.getByRole('table',{name:'Calendar changes'});
      assert.match(await table.innerText(),/Founders Day/);
      assert.match(await table.innerText(),/Term 1/);
      assert.match(await panel.locator('.yp-staffing').innerText(),/Grade 7 B/);
      await screenshot('compare');
      await click('Send for review');
      await panel.getByText('Awaiting review',{exact:true}).waitFor();
      for(const label of ['Publish calendar','Approve calendar','Edit draft'])assert.equal(await btn(label).count(),0);
      await click('History');
      assert.match(await panel.locator('.yp-history').first().innerText(),/Sent for review/);
      await panel.locator('.yp-history summary').first().click();
      await screenshot('history');
      await click('Calendar');
      await click('Discard draft');
      await click('Discard draft',page.getByRole('dialog'));
      await btn('Clone year').waitFor();
      // Both copied dates have changed from a working day to a weekend or vice versa.
      await click('Clone year');
      await field('New year name').fill('2030–31');
      await field('First day').fill('2030-06-01');
      await field('Last day').fill('2031-03-31');
      await click('Prepare draft');
      await btn('Save draft').waitFor();
      const dialog=page.getByRole('dialog');
      for(const [site,date] of [['Science exhibition','2030-12-14'],['Campus maintenance','2030-12-20']]){
        assert.ok(await btn('Save draft').isDisabled());
        await click('Edit '+site);
        await dialog.getByLabel('Date',{exact:true}).fill(date);
        await click('Apply changes',dialog);
        await dialog.waitFor({state:'hidden'});
      }
      assert.ok(await btn('Save draft').isEnabled());
      await click('Cancel');
      await click('Edit calendar');
      await click('Add holiday');
      await panel.getByPlaceholder('e.g. Founders’ Day').fill('Winter closure');
      await panel.locator('.academic-holiday-fields input[type=date]').fill('2026-12-23');
      await click('Add holiday');
      await click('Save draft');
      assert.match(await table.innerText(),/Winter closure/);
      await go('academic-head#academic-publications');
      await btn('Request changes').waitFor({timeout:30000});
      assert.equal(await btn('Publish calendar').count(),0);
      assert.match(await table.innerText(),/Building repairs/);
      await screenshot('review');
      await click('Request changes');
      await panel.getByRole('alert').waitFor();
      await field('Review comment').fill('Please confirm the building closure with North campus.');
      await click('Request changes');
      await panel.getByText('No calendars awaiting review').waitFor();
      await click('History');
      assert.match(await panel.innerText(),/Please confirm the building closure/);
      await page.reload({waitUntil:'load'});
      await click('Approve calendar');
      await panel.getByText('Approved',{exact:true}).waitFor();
      assert.equal(await btn('Publish calendar').count(),0);
      assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
      console.log('PASS',mobile?'mobile dark':'desktop light','cloning, closure changes, staffing checks, history, review gate, return, approval and preview isolation');
    }catch(error){
      console.error(page.url(),errors,requests, (await panel.count())?(await panel.innerText()).slice(0,400):'panel missing');
      await page.screenshot({path:path('failure')});throw error;
    }finally{await page.close();}
  }
}finally{await browser.close();}
