// Run against local Next with Supabase disabled. All edits use in-memory samples.
import assert from 'node:assert/strict';
import {mkdirSync} from 'node:fs';
import {chromium} from 'playwright';

const origin='http://127.0.0.1:'+Number(process.env.PORT||3289);
const folder='.next/board-profiles-review';
mkdirSync(folder,{recursive:true});
const browser=await chromium.launch({channel:'msedge'});
try {
  for (const mobile of [false,true]) {
    const page=await browser.newPage({viewport:mobile?{width:390,height:844}:{width:1440,height:1000},serviceWorkers:'block'});
    const errors=[],requests=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(15000);
    await page.route('**/*',route=>{
      const r=route.request(),url=new URL(r.url());
      if (url.origin!==origin) return route.abort();
      if (r.method()!=='GET'||(url.pathname.startsWith('/api/')&&url.pathname!=='/api/version')) {
        requests.push([r.method(),url.pathname]);return route.abort();
      }
      return route.continue();
    });
    await page.addInitScript(theme=>localStorage.setItem('academyos.landing-theme',theme),mobile?'dark':'light');
    const panel=page.locator('#board-profiles');
    const dialog=page.getByRole('dialog');
    const button=(name,scope=panel)=>scope.getByRole('button',{name,exact:true});
    const click=name=>button(name).click();
    const confirm=name=>button(name,dialog).click();
    const label=(name,scope=dialog)=>['Board','Required languages','State board name'].includes(name)
      ?scope.getByRole('combobox',{name,exact:true}):scope.getByLabel(name,{exact:true});
    const template=n=>dialog.getByRole('group',{name:'Template '+n,exact:true});
    const path=name=>folder+'/'+(mobile?'mobile-':'desktop-')+name+'.png';
    async function snapshot(name,el=panel) {
      await page.evaluate(()=>document.fonts.ready);
      assert.ok(await el.evaluate(node=>{
        const box=node.getBoundingClientRect();
        return box.left>=-1&&box.right<=innerWidth+1&&node.scrollWidth<=node.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth+1;
      }),name+' fits the viewport');
      await page.screenshot({path:path(name),animations:'disabled'});
    }
    async function open(owner,nav=false) {
      const role=owner?'school-admin':'director';
      const hash=owner?'#setup-board-profiles':'#director-preview-board-profiles';
      await page.goto(origin+'/platform/preview/'+role+(nav?'':hash),{timeout:90000,waitUntil:'load'});
      if(nav&&owner) await page.locator('.app-sidebar a[href="'+hash+'"]').click();
      if(nav&&!owner) {
        await button('Search school pages',page).click();
        await dialog.getByRole('searchbox').fill('board');
        await dialog.getByRole('link',{name:'Board profiles',exact:true}).click();
      }
      await button(owner?'Edit profile':'Approve profile').waitFor({timeout:30000});
      await page.getByRole('heading',{level:1,name:'Board profiles'}).waitFor();
      assert.equal(new URL(page.url()).hash,hash);
    }
    try {
      await open(true,!mobile);
      await snapshot('current');
      await click('Version history');
      const version=panel.locator('details').filter({hasText:'Version 1'});
      await version.locator('summary').click();
      assert.match(await version.innerText(),/33%/);
      await snapshot('history');
      await click('Restore version 1');
      await confirm('Restore as draft');
      await panel.getByText('Based on version 1',{exact:true}).waitFor();
      await click('Current profile');
      assert.match(await panel.locator('.bp-rules').innerText(),/35%/);
      await click('Draft');
      assert.match(await panel.locator('.bp-rules').innerText(),/33%/);
      await click('Discard draft');
      await confirm('Discard draft');
      await click('Edit profile');
      await label('Board').selectOption('CISCE');
      await label('Pass mark (%)').fill('45');
      await label('Minimum attendance (%)').fill('80');
      await label('Required languages').selectOption('3');
      await label('Additional rules (optional)').fill('Practical assessment must be completed in class.');
      await dialog.evaluate(el=>el.scrollTop=0);
      await snapshot('editor',dialog);
      await label('Theory (%)',template(1)).fill('65');
      await confirm('Save draft');
      await dialog.getByRole('alert').filter({hasText:/100%/}).waitFor();
      await label('Practical (%)',template(1)).fill('15');
      await confirm('Add template');
      await label('Template name',template(3)).fill('written assessment');
      assert.ok(await button('Save draft',dialog).isDisabled());
      await dialog.getByRole('alert').filter({hasText:/different name/}).waitFor();
      await label('Template name',template(3)).fill('Class activity');
      await label('Total marks',template(3)).fill('25');
      await snapshot('templates',dialog);
      await confirm('Save draft');
      await panel.getByRole('heading',{name:'CISCE (ICSE / ISC)'}).waitFor();
      assert.equal(await panel.locator('.bp-templates > li').count(),3);
      await snapshot('draft');
      await click('Edit draft');
      await confirm('Remove template 3');
      await label('Board').selectOption('State');
      await label('State board name').fill('Rajasthan Board');
      await confirm('Save draft');
      await panel.getByRole('heading',{name:'Rajasthan Board'}).waitFor();
      await click('Submit for approval');
      await confirm('Submit for approval');
      await panel.getByText('Awaiting approval',{exact:true}).waitFor();
      assert.equal(await button('Edit draft').count()+await button('Approve profile').count(),0);
      await click('Current profile');
      await panel.getByRole('heading',{name:'CBSE'}).waitFor();
      await open(false,!mobile);
      await snapshot('review');
      assert.equal(await button('Edit profile').count(),0);
      await click('Request changes');
      assert.ok(await button('Request changes',dialog).isDisabled());
      await dialog.getByRole('textbox').fill('Please revise the practical assessment.');
      await confirm('Request changes');
      await panel.getByText('Please revise the practical assessment.',{exact:true}).waitFor();
      // A same-document hash visit preserves the prior decision. Reload for a fresh submission.
      await page.reload({waitUntil:'load'});
      await button('Approve profile').waitFor();
      await click('Approve profile');
      await confirm('Approve profile');
      await panel.getByText('Approved · Version 3',{exact:true}).waitFor();
      assert.match(await panel.locator('.bp-templates').innerText(),/30%/);
      await click('Version history');
      await panel.getByText('Version 3 · CBSE',{exact:true}).waitFor();
      assert.equal(await panel.locator('details').count(),3);
      assert.deepEqual(requests,[]);
      assert.deepEqual(errors,[]);
      console.log('PASS',mobile?'mobile dark':'desktop light','rules, templates, review, restoration, approved versions and preview isolation');
    } catch(error) {
      console.error(page.url(),errors,requests);
      await page.screenshot({path:path('failure')});throw error;
    } finally {await page.close();}
  }
} finally {await browser.close();}
