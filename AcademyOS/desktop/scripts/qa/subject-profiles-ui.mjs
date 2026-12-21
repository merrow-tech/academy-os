// Run against local Next with Supabase disabled. No network writes.
import assert from 'node:assert/strict';
import {mkdirSync} from 'node:fs';
import {chromium} from 'playwright';

const origin='http://127.0.0.1:'+Number(process.env.PORT||3289);
const folder='.next/subject-review';
mkdirSync(folder,{recursive:true});
const browser=await chromium.launch({channel:'msedge'});
try {
  for (const mobile of [false,true]) {
    const page=await browser.newPage({viewport:mobile?{width:390,height:844}:{width:1440,height:1000},serviceWorkers:'block'});
    const errors=[],writes=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(12000);
    await page.route('**/*',route=>{
      const r=route.request(),url=new URL(r.url());
      if (url.origin!==origin) return route.abort();
      if (r.method()!=='GET'||(url.pathname.startsWith('/api/')&&url.pathname!=='/api/version')) {
        writes.push([r.method(),url.pathname]);return route.abort();
      }
      return route.continue();
    });
    await page.addInitScript(theme=>localStorage.setItem('academyos.landing-theme',theme),mobile?'dark':'light');
    const button=(name,scope=page)=>scope.getByRole('button',{name,exact:true});
    const dialog=page.getByRole('dialog');
    const field=name=>dialog.getByLabel(name,{exact:true});
    const code=field('Subject code');
    const grade=page.getByLabel('Filter subjects by grade');
    const card=page.locator('section[aria-labelledby="academic-subjects-heading"]');
    const item=name=>card.locator('li').filter({has:page.getByText(name,{exact:true})});
    const apply=button('Apply to draft',dialog);
    const save=button('Save changes',page.locator('.academic-save-bar'));
    const path=name=>folder+'/'+(mobile?'mobile-':'desktop-')+name+'.png';
    const go=hash=>page.evaluate(h=>{location.hash=h;},hash);
    async function snapshot(el,name) {
      if (el===dialog) await el.evaluate(node=>{node.scrollTop=0;});
      await el.screenshot({path:path(name),animations:'disabled'});
      assert.ok(await el.evaluate(node=>{
        const box=node.getBoundingClientRect();
        return box.left>=-1&&box.right<=innerWidth+1&&node.scrollWidth<=node.clientWidth+1;
      }),name+' fits the viewport');
    }
    try {
      await page.goto(origin+'/platform/preview/school-admin#setup-academics',{waitUntil:'domcontentloaded',timeout:90000});
      await button('Edit Science').waitFor({timeout:30000});
      await snapshot(card,'overview');
      await grade.selectOption('Grade 3');
      assert.equal(await item('Science').count(),0);
      assert.equal(await item('Mathematics').count(),1);
      await grade.selectOption('');
      await button('Edit Science').click();
      assert.equal(await code.inputValue(),'SCI');
      await field('Grade 6 practical percentage').fill('35');
      assert.equal(await field('Grade 6 theory percentage').inputValue(),'65');
      await button('Use Grade 6 settings for all',dialog).click();
      assert.equal(await field('Grade 8 practical percentage').inputValue(),'35');
      await button('Cancel',dialog).click();
      assert.match(await item('Science').innerText(),/30% practical/);

      // A grade can be removed from more than one subject in the same draft.
      await button('Grade 8',page.locator('.academic-grade-options')).click();
      assert.ok(await save.isDisabled());
      for (const name of ['Science','English']) {
        await button('Edit '+name).click();
        await dialog.getByText(/remove settings for Grade 8/).waitFor();
        await apply.click();
        assert.doesNotMatch(await item(name).innerText(),/Grade 8|Review removed grades/);
      }
      // The North campus Reading circle still has a Grade 8 student.
      await page.locator('.academic-save-bar').getByText(/Reading circle/).waitFor();
      assert.ok(await save.isDisabled());
      await button('Discard').click();
      assert.match(await item('Science').innerText(),/Grade 8/);

      await card.getByRole('combobox',{name:'New subject'}).fill('French');
      await button('Add subject',card).click();
      await button('Configure French').click();
      await code.fill('sci');
      assert.ok(await apply.isDisabled());
      assert.match(await dialog.getByRole('alert').innerText(),/already used for Science/);
      await code.fill('fr-02');
      await button('Clear grades',dialog).click();
      assert.ok(await apply.isDisabled());
      await button('Grade 6',dialog).click();
      await button('Grade 7',dialog).click();
      await field('Grade 6 requirement').selectOption('elective');
      await field('Grade 6 language').selectOption('second');
      await field('Grade 6 theory percentage').fill('101');
      assert.ok(await apply.isDisabled());
      await field('Grade 6 theory percentage').fill('80');
      assert.equal(await field('Grade 6 practical percentage').inputValue(),'20');
      await button('Use Grade 6 settings for all',dialog).click();
      assert.equal(await field('Grade 7 language').inputValue(),'second');
      await field('Grade 7 requirement').selectOption('compulsory');
      await field('Grade 7 practical percentage').fill('40');
      await snapshot(dialog,'editor');
      await apply.click();
      await grade.selectOption('Grade 6');
      assert.match(await item('French').innerText(),/FR-02/);
      assert.match(await item('French').innerText(),/Elective/);
      assert.match(await item('French').innerText(),/Second language/);
      await grade.selectOption('Grade 7');
      assert.match(await item('French').innerText(),/Compulsory/);
      assert.match(await item('French').innerText(),/60% theory/);
      await save.click();
      await page.locator('.academic-save-bar[data-saved="true"]').waitFor();
      await snapshot(card,'grade');

      await go('setup-academic-groups');
      await button('Electives').click();
      await button('New elective').click();
      await field('Subject').selectOption('French');
      assert.ok(await dialog.getByRole('checkbox',{name:'Aarav Mehta (Grade 6 A)'}).isEnabled());
      assert.ok(await dialog.getByRole('checkbox',{name:'Anika Mehta (Grade 7 B)'}).isDisabled());
      await button('Cancel',dialog).click();
      await go('setup-academics');
      await button('Edit French').click();
      assert.equal(await code.inputValue(),'FR-02');
      await button('Reset settings',dialog).click();
      await button('Reset settings',dialog).click();
      await button('Configure French').waitFor();
      await button('Discard').click();
      await button('Edit French').waitFor();
      await button('Edit English').click();
      await field('Grade 6 requirement').selectOption('compulsory');
      await apply.click();
      await page.locator('.academic-save-bar').getByText(/Creative writing/).waitFor();
      assert.ok(await save.isDisabled());
      await button('Discard').click();
      await button('Remove French').click();
      assert.equal(await item('French').count(),0);
      await button('Discard').click();
      await button('Edit French').waitFor();
      assert.deepEqual(errors,[]);
      assert.deepEqual(writes,[]);
      console.log('PASS',mobile?'mobile dark':'desktop light','codes, grade rules, language options, weight totals, save, discard, group eligibility and preview isolation');
    } catch(error) {
      console.error(page.url(),errors,writes);
      await page.screenshot({path:path('failure')});throw error;
    } finally {await page.close();}
  }
} finally {await browser.close();}
