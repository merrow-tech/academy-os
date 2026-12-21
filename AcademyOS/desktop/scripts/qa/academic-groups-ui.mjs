// Run against local Next with NEXT_PUBLIC_SUPABASE_ENABLED=false. All edits use preview data.
import assert from 'node:assert/strict';
import {mkdirSync} from 'node:fs';
import {chromium} from 'playwright';

const origin='http://127.0.0.1:'+Number(process.env.PORT||3289);
const folder='.next/academic-groups-review';
mkdirSync(folder,{recursive:true});
const browser=await chromium.launch({channel:'msedge'});
try {
  for (const mobile of [false,true]) {
    const page=await browser.newPage({
      viewport:mobile?{width:390,height:844}:{width:1440,height:1000},
      serviceWorkers:'block',
    });
    const errors=[],requests=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.route('**/api/**',route=>{
      const request=route.request(),url=new URL(request.url());
      if (url.origin===origin && url.pathname==='/api/version' && request.method()==='GET') return route.continue();
      requests.push(url.pathname);
      return route.abort();
    });
    await page.addInitScript(theme=>localStorage.setItem('academyos.landing-theme',theme),mobile?'dark':'light');
    page.setDefaultTimeout(12000);
    const file=name=>folder+'/'+(mobile?'mobile-':'desktop-')+name+'.png';
    const panel=page.locator('#academic-groups'),dialog=page.getByRole('dialog');
    const button=(name,scope=panel)=>scope.getByRole('button',{name,exact:true});
    const click=name=>button(name).click();
    const edit=name=>button(name,dialog).click();
    const field=name=>dialog.getByLabel(name,{exact:true});
    const person=name=>dialog.getByRole('checkbox',{name,exact:true});
    const aarav=person('Aarav Mehta (Grade 6 A)'),kabir=person('Kabir Sen (Grade 6 B)');
    const anika=person('Anika Mehta (Grade 7 B)'),zoya=person('Zoya Khan (Grade 6 A)');
    const maya=person('Maya Rao'),ira=person('Ira Sen');
    const campus=panel.getByRole('combobox',{name:'Campus'});
    const row=name=>panel.getByRole('listitem').filter({has:page.getByRole('heading',{name,exact:true})});
    async function go(role) {
      const hash=role==='school-admin'?'#setup-academic-groups':'#academic-groups';
      await page.goto(origin+'/platform/preview/'+role+hash,{timeout:90000,waitUntil:'domcontentloaded'});
      await button('Manage Maths workshop').waitFor({timeout:30000});
      assert.equal(await campus.inputValue(),'c1');
    }
    async function snapshot(element,name) {
      if (element===dialog) await dialog.evaluate(el=>{el.scrollTop=0;});
      await element.screenshot({path:file(name),animations:'disabled'});
      assert.ok(await element.evaluate(el=>{
        const bounds=el.getBoundingClientRect();
        return el.scrollWidth<=el.clientWidth+1 && bounds.left>=-1 && bounds.right<=innerWidth+1;
      }),name+' fits the viewport');
      assert.ok(await element.evaluate(el=>Array.from(el.querySelectorAll('.agp-search input')).every(input=>{
        const icon=input.parentElement.querySelector('svg');
        return input.getBoundingClientRect().left+parseFloat(getComputedStyle(input).paddingLeft)>=icon.getBoundingClientRect().right+4;
      })),name+' search text clears its icon');
    }
    async function save(name='Save changes') {
      await edit(name);
      await dialog.waitFor({state:'hidden'});
    }
    async function close() {
      await page.keyboard.press('Escape');
      await dialog.waitFor({state:'hidden'});
    }
    try {
      await go('school-admin');
      assert.match(await row('Maths workshop').innerText(),/3 of 4 seats/);
      await click('Manage Maths workshop');
      assert.equal(await field('Subject').inputValue(),'Mathematics');
      await edit('Students');
      assert.ok(await aarav.isChecked());
      assert.ok(await anika.isChecked());
      await field('Filter by class').selectOption({label:'Grade 6 B'});
      assert.equal(await aarav.count(),0);
      await kabir.check();
      await field('Filter by class').selectOption('');
      assert.ok(await zoya.isDisabled());
      await kabir.uncheck();
      assert.ok(await zoya.isEnabled());
      await kabir.check();
      await field('Student limit').fill('3');
      await dialog.getByRole('alert').waitFor();
      assert.ok(await button('Save changes',dialog).isDisabled());
      await field('Student limit').fill('4');
      await snapshot(dialog,'full-group');
      await edit('Teachers');
      assert.ok(await maya.isChecked());
      await ira.check();
      await save();
      const workshop=row('Maths workshop');
      assert.match(await workshop.innerText(),/4 of 4 seats/);
      assert.match(await workshop.innerText(),/Ira Sen/);
      await click('History for Maths workshop');
      const events=dialog.locator('ol > li');
      await events.nth(1).waitFor();
      assert.equal(await events.count(),2);
      const latest=events.first();
      await latest.locator('details').first().waitFor();
      for (const details of await latest.locator('details').all()) {
        if (!await details.evaluate(el=>el.open)) await details.locator('summary').click();
      }
      assert.match(await latest.innerText(),/Kabir Sen/);
      assert.match(await latest.innerText(),/Ira Sen/);
      await snapshot(dialog,'history');
      await close();

      await click('New group');
      await field('Group name').fill('Science lab');
      await field('Subject').selectOption({label:'Science'});
      await field('Student limit').fill('2');
      await edit('Teachers');
      await maya.check();
      await edit('Students');
      await aarav.check();
      await anika.check();
      await save('Create group');
      assert.match(await row('Science lab').innerText(),/2 of 2 seats/);
      await snapshot(panel,'teaching-groups');
      const search=panel.getByRole('searchbox',{name:'Search groups'});
      await search.fill('Ira Sen');
      assert.equal(await row('Science lab').count(),0);
      await workshop.waitFor();
      await search.clear();
      await click('Manage Science lab');
      await edit('Archive group');
      await save('Confirm archive');
      await panel.locator('summary').filter({hasText:'Archived (1)'}).click();
      assert.equal(await button('Manage Science lab').count(),0);
      await click('History for Science lab');
      await events.nth(1).waitFor();
      assert.match(await latest.innerText(),/archiv/i);
      await close();

      await go('principal');
      await click('Electives');
      await button('Manage Creative writing').waitFor();
      await click('New elective');
      await field('Elective name').fill('Debate');
      await field('Student limit').fill('4');
      await field('Subject').selectOption({label:'English'});
      await edit('Students');
      assert.ok(await aarav.isDisabled());
      assert.ok(await kabir.isDisabled());
      assert.equal(await field('Subject').getByRole('option',{name:'Science'}).count(),0);
      await field('Subject').selectOption({label:'Mathematics'});
      assert.ok(await aarav.isEnabled());
      await field('Subject').selectOption({label:'English'});
      await anika.check();
      await snapshot(dialog,'elective-conflicts');
      await edit('Teachers');
      await ira.check();
      await save('Create elective');
      assert.match(await row('Debate').innerText(),/1 of 4 seats/);
      await snapshot(panel,'principal-electives');
      await campus.selectOption('c2');
      await button('Manage Field studies').waitFor();
      assert.equal(await row('Debate').count(),0);
      await click('Manage Field studies');
      await edit('Students');
      assert.equal(await aarav.count(),0);
      assert.ok(await person('Diya Rao (Grade 8 A)').isChecked());
      await close();
      await campus.selectOption('c1');
      await button('Manage Debate').waitFor();

      await go('school-office');
      await click('Houses');
      await click('Manage Sapphire');
      assert.equal(await dialog.getByRole('button',{name:/^Archive/}).count(),0);
      await field('Student limit').fill('3');
      await edit('Students');
      assert.ok(await aarav.isDisabled());
      await kabir.check();
      await snapshot(dialog,'house-conflicts');
      await edit('Teachers');
      await maya.check();
      await save();
      assert.match(await row('Sapphire').innerText(),/1 of 3 seats/);
      await snapshot(panel,'office-houses');
      await click('Manage Emerald');
      await edit('Students');
      assert.ok(await kabir.isDisabled());
      assert.ok(await aarav.isChecked());
      await close();
      assert.deepEqual(requests,[]);
      assert.deepEqual(errors,[]);
      console.log('PASS',mobile?'mobile dark':'desktop light','group rosters, capacity, history, archive, elective and house conflicts, campus switching and preview isolation');
    } catch (error) {
      await page.screenshot({path:file('failure')});
      console.error(page.url(),errors,requests);
      throw error;
    } finally {await page.close();}
  }
} finally {await browser.close();}
