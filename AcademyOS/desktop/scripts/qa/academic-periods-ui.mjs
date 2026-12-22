// Run against a local Next server with NEXT_PUBLIC_SUPABASE_ENABLED=false.
import assert from 'node:assert/strict';
import {mkdirSync} from 'node:fs';
import {chromium} from 'playwright';

const origin = 'http://127.0.0.1:' + Number(process.env.PORT || 3289);
const folder = '.next/academic-periods-review';
mkdirSync(folder, {recursive:true});
const browser = await chromium.launch({channel:'msedge'});
try {
  for (const mobile of [false, true]) {
    const page = await browser.newPage({
      viewport:mobile ? {width:390,height:844} : {width:1440,height:1000},
      serviceWorkers:'block',
    });
    const errors = [], requests = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/api/**', route => {
      // Production builds check the local app version independently of the sample workspace.
      const url = new URL(route.request().url());
      if (url.origin===origin && url.pathname==='/api/version' && route.request().method()==='GET') return route.continue();
      requests.push(url.pathname);
      return route.abort();
    });
    await page.addInitScript(theme => localStorage.setItem('academyos.landing-theme', theme), mobile?'dark':'light');
    page.setDefaultTimeout(12000);
    const go = role => page.goto(origin + '/platform/preview/' + role, {timeout:90000,waitUntil:'domcontentloaded'});
    const file = key => folder + '/' + (mobile?'mobile-':'desktop-') + key + '.png';
    const button = (name,scope=page) => scope.getByRole('button',{name,exact:true});
    const dialog = page.getByRole('dialog');
    const field = name => dialog.getByLabel(name,{exact:true});
    const submit = name => button(name,dialog).click();
    const fits = async element => assert.ok(await element.evaluate(el =>
      el.scrollWidth<=el.clientWidth+1 && el.getBoundingClientRect().right<=innerWidth+1
    ), 'Content fits the viewport');
    const snapshot = async (element,key) => {
      await fits(element);
      await element.screenshot({path:file(key),animations:'disabled'});
    };
    try {
      await go('school-admin#setup-academics');
      await page.locator('.academic-published a').click();
      await button('Edit calendar').click();
      await button('Add term').waitFor({timeout:30000});
      await button('Add term').click();
      await field('Term name').fill('Term 3');
      await field('Starts on').fill('2027-01-08');
      await field('Ends on').fill('2027-03-31');
      await submit('Add term');
      assert.match(await dialog.getByRole('alert').innerText(),/overlaps/);
      await field('Starts on').fill('2027-01-09');
      await submit('Add term');
      await button('Add assessment period').click();
      await field('Term').selectOption({label:'Term 3'});
      await field('Assessment name').fill('Final exams');
      await field('Starts on').fill('2027-01-07');
      await field('Ends on').fill('2027-03-16');
      await submit('Add assessment period');
      assert.match(await dialog.getByRole('alert').innerText(),/within/);
      await field('Starts on').fill('2027-03-12');
      await snapshot(dialog,'editor');
      await submit('Add assessment period');
      await button('Remove Term 3').click();
      await page.getByText(/Move or remove the assessment/).waitFor();
      await button('Edit Final exams').click();
      await field('Assessment name').fill('Final assessments');
      await submit('Apply changes');
      await snapshot(page.locator('.academic-periods').first(),'terms');
      await button('Add exception').click();
      await field('Campus').selectOption('c1');
      await field('Day type').selectOption('holiday');
      await field('Date').fill('2026-12-12');
      await field('Reason').fill('Local festival');
      await submit('Add exception');
      assert.match(await dialog.getByRole('alert').innerText(),/already has/);
      await field('Date').fill('2026-12-21');
      await submit('Add exception');
      await snapshot(page.locator('.academic-periods').last(),'exceptions');
      await button('Save draft').click();
      await button('Edit draft').waitFor();
      await page.evaluate(()=>{location.hash='setup-overview'});
      await button('Add term').waitFor({state:'detached'});
      await page.evaluate(()=>{location.hash='setup-academic-publications'});
      await button('Edit draft').click();
      await button('Edit Final assessments').waitFor();
      await button('Remove Local festival').click();
      await button('Remove Final assessments').click();
      await button('Remove Term 3').click();
      await button('Edit Term 3').waitFor({state:'detached'});
      await button('Cancel').click();
      await button('Edit draft').click();
      await button('Edit Term 3').waitFor();
      await button('Edit Local festival').waitFor();
      await button('Cancel').click();
      await page.evaluate(()=>{location.hash='setup-academics'});
      await button('Lock Term 1').waitFor();
      assert.doesNotMatch(await page.locator('.academic-form').innerText(),/Term 3|Local festival/);

      const change = async (name, reason) => {
        const action = reason ? 'Reopen' : 'Lock';
        const confirm = action + (name.startsWith('Term') ? ' term' : ' assessment period');
        await button(action+' '+name).click();
        if (reason) {
          const input = dialog.getByRole('textbox',{name:/Reason for reopening/});
          assert.ok(await button(confirm,dialog).isDisabled());
          await input.fill('  x  ');
          assert.ok(await button(confirm,dialog).isDisabled());
          await input.fill(reason);
          if (name==='Term 1') await snapshot(dialog,'reopen');
        }
        await submit(confirm);
        await dialog.waitFor({state:'detached'});
        await button((reason?'Lock ':'Reopen ')+name).waitFor();
      };
      assert.equal(await button('Lock Term 2').count(),0);
      assert.equal(await button('Lock Winter assessments').count(),0);
      await change('Term 1');
      for (const name of ['Term 1','Midyear assessment']) {
        assert.equal(await button('Edit '+name).count(),0);
        assert.equal(await button('Remove '+name).count(),0);
      }
      await page.getByText('Locked with term',{exact:true}).waitFor();
      await snapshot(page.locator('.academic-periods').first(),'locked');
      await change('Term 1','Correct the September report dates');
      assert.ok(await button('Lock Midyear assessment').isEnabled());
      await change('Midyear assessment');
      await change('Term 1');
      assert.equal(await button('Reopen Midyear assessment').count(),0);
      await change('Term 1','Add the missing holiday');
      assert.ok(await button('Lock Term 1').isEnabled());
      assert.ok(await button('Reopen Midyear assessment').isEnabled());
      await page.evaluate(()=>{location.hash='setup-timetable'});
      await page.getByLabel('Timetable date').fill('2026-09-23');
      await page.getByText(/Midyear assessment.*is locked/).waitFor();
      assert.ok(await button('Add period').isDisabled());
      await page.evaluate(()=>{location.hash='setup-academics'});
      await change('Midyear assessment','Correct a missing mark');
      await button('Period history').click();
      const history = dialog.locator('.academic-history ol li');
      assert.match(await history.first().innerText(),/Riya Shah reopened the assessment period Midyear assessment/);
      assert.deepEqual(await dialog.locator('blockquote').allInnerTexts(),
        ['Correct a missing mark','Add the missing holiday','Correct the September report dates']);
      assert.match(await history.nth(2).innerText(),/locked the term Term 1/);
      await snapshot(dialog,'history');
      await page.keyboard.press('Escape');

      const calendar = page.locator('#school-calendar');
      const term = calendar.locator('.school-calendar-periods > [data-kind="term"]');
      const assessment = calendar.locator('.school-calendar-periods > [data-kind="assessment"]');
      const extra = calendar.locator('.agenda-entry[data-kind="working_day"]');
      const holiday = calendar.locator('.agenda-entry[data-kind="campus_holiday"]');
      await go('director#director-preview-school-calendar');
      await calendar.getByText('Winter assessments',{exact:true}).waitFor();
      assert.equal(await term.count(),1);
      assert.equal(await assessment.count(),1);
      assert.equal(await term.locator('.calendar-lock').innerText(),'Open');
      assert.equal(await assessment.locator('.calendar-lock').innerText(),'Open');
      assert.match(await extra.innerText(),/Main campus/);
      assert.match(await holiday.innerText(),/North campus/);
      if (mobile) {
        await snapshot(calendar.locator('.calendar-month-view'),'calendar');
        await snapshot(calendar.locator('.school-calendar-agenda'),'agenda');
      } else await snapshot(calendar,'calendar');
      await calendar.locator('td[data-period="assessment"] > button').filter({hasText:/^16$/}).click();
      await button('Show full month',calendar).waitFor();
      assert.equal(await assessment.count(),1);
      assert.equal(await term.count(),1);
      assert.equal(await extra.count(),0);
      await button('Show full month',calendar).click();
      await button('Next month',calendar).click();
      await calendar.getByRole('table',{name:'January 2027'}).waitFor();
      assert.match(await term.innerText(), /Term 2/);
      assert.equal(await assessment.count(),0);
      await button('Previous month',calendar).click();
      await holiday.waitFor();
      for (const role of ['student','guardian']) {
        await go(role);
        await page.locator('#family-overview[data-current-register]').waitFor();
        if (mobile) await page.getByLabel('Jump to section').selectOption({label:'Calendar'});
        else await page.getByRole('link',{name:'Calendar',exact:true}).click();
        await extra.waitFor();
        assert.equal(await holiday.count(),0);
        assert.doesNotMatch(await calendar.innerText(), /Campus maintenance|Term review meeting/);
        assert.equal(await assessment.count(),1);
        await fits(calendar);
      }
      assert.deepEqual(requests,[]);
      assert.deepEqual(errors,[]);
      console.log('PASS',mobile?'mobile dark':'desktop light','academic settings, conflicts, drafts, nested locks, reopening, history and calendar previews');
    } catch (error) {
      await page.screenshot({path:file('failure')});
      console.error(page.url(), errors, requests);
      throw error;
    } finally {
      await page.close();
    }
  }
} finally { await browser.close(); }
