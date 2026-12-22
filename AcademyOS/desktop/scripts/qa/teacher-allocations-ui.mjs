// Local School Admin preview only. Block all network writes.
import assert from 'node:assert/strict';
import {mkdirSync} from 'node:fs';
import {chromium} from 'playwright';

const origin='http://127.0.0.1:'+Number(process.env.PORT||3292);
const folder='.next/teacher-allocations-review';
mkdirSync(folder,{recursive:true});
const browser=await chromium.launch({channel:'msedge'});
try {
  for(const mobile of [false,true]){
    const page=await browser.newPage({viewport:mobile?{width:375,height:812}:{width:1440,height:1000},serviceWorkers:'block'});
    const errors=[],requests=[];
    page.on('pageerror',error=>errors.push(error.message));
    page.setDefaultTimeout(12000);
    await page.route('**/*',route=>{
      const request=route.request(),url=new URL(request.url());
      if(url.origin!==origin)return route.abort();
      if(request.method()!=='GET'||(url.pathname.startsWith('/api/')&&url.pathname!=='/api/version')){
        requests.push([request.method(),url.pathname]);return route.abort();
      }
      return route.continue();
    });
    await page.addInitScript(theme=>localStorage.setItem('academyos.landing-theme',theme),mobile?'dark':'light');
    const panel=page.locator('#teacher-allocations'),dialog=page.getByRole('dialog');
    const btn=(name,scope=panel)=>scope.getByRole('button',{name,exact:true});
    const click=(name,scope)=>btn(name,scope).click();
    const field=name=>['Teacher','Responsibility'].includes(name)?dialog.getByRole('combobox',{name,exact:true}):dialog.getByLabel(name,{exact:true});
    const group=name=>panel.locator('.ta-class').filter({hasText:name});
    const row=(g,name)=>g.locator('.ta-assignment').filter({hasText:name});
    const load=name=>panel.locator('.ta-load').filter({hasText:name});
    const path=name=>folder+'/'+(mobile?'mobile-':'desktop-')+name+'.png';
    async function snapshot(name,el=panel){
      await page.evaluate(()=>document.fonts.ready);
      assert.ok(await el.evaluate(node=>{
        const rect=node.getBoundingClientRect();
        return rect.left>=-1&&rect.right<=innerWidth+1&&node.scrollWidth<=node.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth+1;
      }),name+' fits the screen');
      await page.screenshot({path:path(name),animations:'disabled'});
    }
    const go=async(name)=>{
      const g=group(name),header=g.locator('.ta-group');
      if(await header.getAttribute('aria-expanded')!=='true')await header.click();
      return g;
    };
    try {
      const hash='#setup-teacher-allocations';
      await page.goto(origin+'/platform/preview/school-admin'+(mobile?hash:''),{timeout:90000,waitUntil:'load'});
      if(!mobile)await page.locator('.app-sidebar a[href="'+hash+'"]').click();
      await btn('Workload').waitFor({timeout:30000});
      assert.equal(new URL(page.url()).hash,hash);
      const seven=await go('Grade 7 B');
      assert.ok(await panel.locator('.ta-search input').evaluate(input=>parseFloat(getComputedStyle(input).paddingLeft)>=30),'Search text clears the icon');
      await snapshot('classes');
      await click('Assign class teacher',seven);
      await field('Teacher').waitFor();
      assert.deepEqual(await field('Teacher').locator('option').allTextContents(),['Select a teacher','Maya Rao','Ira Sen']);
      await field('Teacher').selectOption('ira');
      await field('Periods per week').fill('3');
      await snapshot('assign',dialog);
      await click('Save assignment',dialog);
      await dialog.waitFor({state:'hidden'});
      await row(seven,'Ira Sen').waitFor();
      await click('Add subject teacher',seven);
      assert.equal(await field('Responsibility').inputValue(),'Science');
      await field('Responsibility').selectOption('');
      await dialog.getByText(/already has a class teacher/).waitFor();
      await field('Responsibility').selectOption('Mathematics');
      await field('Teacher').selectOption('teacher');
      await field('Periods per week').fill('6');
      await click('Save assignment',dialog);
      await dialog.getByText(/already has this subject/).waitFor();
      await field('Responsibility').selectOption('Science');
      await field('Teacher').selectOption('ira');
      await dialog.getByText(/Ira Sen will have 9 periods per week/).waitFor();
      await click('Save assignment',dialog);
      await dialog.waitFor({state:'hidden'});
      await seven.getByText('Covered',{exact:true}).waitFor();
      await click('Show gaps only');
      assert.equal(await seven.count(),0);
      await click('Show all classes');
      await go('Grade 7 B');
      await click('Change',row(seven,'Class teacher'));
      await field('First day').fill('2026-12-10');
      await field('Teacher').selectOption('teacher');
      await click('Save changes',dialog);
      await dialog.waitFor({state:'hidden'});
      await seven.getByText('Scheduled',{exact:true}).waitFor();
      await snapshot('scheduled');
      await click('Workload');
      assert.match(await load('Ira Sen').locator('summary').innerText(),/9 periods/);
      await panel.getByLabel('Workload date').fill('2026-12-10');
      assert.match(await load('Ira Sen').locator('summary').innerText(),/6 periods/);
      await load('Ira Sen').locator('summary').click();
      await snapshot('workload');
      await click('Classes');
      await go('Grade 7 B');
      await click('Cancel',row(seven,'Scheduled'));
      await dialog.getByText(/end date stays unchanged/).waitFor();
      await click('Cancel assignment',dialog);
      await dialog.waitFor({state:'hidden'});
      await click('End',row(seven,'Science'));
      await click('End assignment',dialog);
      await dialog.waitFor({state:'hidden'});
      await seven.getByText('Staffing gap',{exact:true}).waitFor();
      await panel.getByLabel('Campus',{exact:true}).selectOption('c2');
      assert.equal(await panel.locator('.ta-class').count(),1);
      await click('Add subject teacher',await go('Grade 8 A'));
      await field('Teacher').waitFor();
      assert.equal(await field('Teacher').locator('option[value="ira"]').count(),0);
      await click('Cancel',dialog);
      await click('History');
      await panel.getByText('Changed',{exact:true}).waitFor();
      assert.match(await panel.innerText(),/Previously Ira Sen/);
      await snapshot('history');
      assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
      console.log('PASS',mobile?'mobile dark':'desktop light','campus scope, class gaps, assignment, subject, handover, workload, end, cancellation, history and preview isolation');
    }catch(error){
      console.error(page.url(),errors,requests);
      await page.screenshot({path:path('failure')});throw error;
    }finally{await page.close();}
  }
}finally{await browser.close();}
