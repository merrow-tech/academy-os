// Run against the local Next server with NEXT_PUBLIC_SUPABASE_ENABLED=false.
import assert from 'node:assert/strict';
import {chromium} from 'playwright';

const origin = new URL(process.env.ORIGIN || 'http://127.0.0.1:' + (process.env.PORT || 3289));
assert(['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname), 'Use the local preview server');
const browser = await chromium.launch({channel: 'msedge'});
try {
  for (const mobile of [false, true]) {
    const viewport = mobile ? {width: 390, height: 844} : {width: 1400, height: 930};
    const page = await browser.newPage({viewport, serviceWorkers: 'block'});
    const errors = [], requests = [];
    page.setDefaultTimeout(12000);
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/api/**', route => {
      requests.push(new URL(route.request().url()).pathname);
      return route.abort();
    });
    await page.addInitScript(theme => localStorage.setItem('academyos.landing-theme', theme), mobile ? 'dark' : 'light');
    const panel = page.locator('#family-alumni');
    const button = name => panel.getByRole('button', {name, exact: true});
    const history = panel.locator('summary');
    const jump = page.getByLabel('Jump to section');
    const navigate = async role => {
      await page.goto(new URL('/platform/preview/' + role, origin).href, {waitUntil: 'domcontentloaded', timeout: 85000});
      await page.locator('#family-overview[data-current-register]').waitFor();
    };
    const fits = async () => assert.ok(
      await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth + 1),
      'Consent controls fit the viewport'
    );
    try {
      await navigate('student');
      if (mobile) await jump.selectOption({label: 'Alumni invitations'});
      else await page.getByRole('link', {name: 'Alumni invitations', exact: true}).click();
      await panel.getByText('Not opted in', {exact: true}).waitFor();
      assert.match(await panel.innerText(), /riya@example\.com/);
      await button('Opt in').press('Enter');
      await button('Confirm opt-in').waitFor();
      await fits();
      await button('Cancel').click();
      await button('Opt in').waitFor();
      assert.equal(await history.count(), 0, 'Cancelling does not record consent');
      await button('Opt in').click();
      await button('Confirm opt-in').click();
      await panel.getByRole('status').filter({hasText: /^Opted in$/}).waitFor();
      await button('Withdraw consent').click();
      await panel.getByText('Withdrawn', {exact: true}).waitFor();
      await button('Opt in again').click();
      await button('Confirm opt-in').click();
      await button('Withdraw consent').waitFor();
      await history.click();
      assert.deepEqual(await panel.locator('li > span:first-child').allTextContents(),
        ['Opted in', 'Withdrew consent', 'Opted in']);
      assert.equal(await panel.locator('li time[datetime]').count(), 3);
      await fits();
      await panel.screenshot({animations: 'disabled', path: '.next/alumni-review/' + (mobile ? 'mobile' : 'desktop') + '.png'});
      await navigate('guardian');
      assert.equal(await panel.count(), 0, 'Guardian cannot manage a graduate’s consent');
      assert.equal(await jump.locator('option[value="alumni"]').count(), 0);
      assert.deepEqual(requests.filter(path => path.includes('alumni')), [], 'No live alumni requests');
      assert.deepEqual(errors, []);
      console.log('PASS', viewport.width, 'student consent, cancellation, withdrawal, rejoin, history, guardian exclusion, sample isolation');
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}
