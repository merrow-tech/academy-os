// Teacher workspace and role-preview QA.
// Visits every teacher route and all 27 /platform/preview/<role> slugs at desktop and phone widths,
// exercises the main interactions, and fails on page errors, console errors or horizontal overflow.
//
// Usage: node scripts/qa/teacher-previews-check.mjs            (needs the dev server on BASE_URL, default http://127.0.0.1:3000)
//        ONLY=teacher|previews  THEME=light|dark
import {chromium} from 'playwright';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const only = process.env.ONLY;
const theme = process.env.THEME === 'dark' ? 'dark' : 'light';
const teacherRoutes = ['/teacher', '/teacher/classes', '/teacher/timetable', '/teacher/attendance', '/teacher/lessons', '/teacher/assignments', '/teacher/assessments', '/teacher/inbox', '/teacher/work'];
const slugs = ['access', 'school-admin', 'director', 'principal', 'school-office', 'academic-head', 'operations-head', 'subject-teacher', 'class-teacher', 'student', 'guardian', 'admissions', 'timetable', 'exams', 'finance', 'hr', 'library', 'transport', 'facilities', 'communications', 'laboratories', 'arts', 'sports', 'counseling', 'medical', 'it', 'board'];
const viewports = {desktop: {width: 1440, height: 900}, tablet: {width: 1024, height: 768}, mobile: {width: 390, height: 844}};
// Dev-server chatter that is not an application error.
const noise = [/\[HMR\]/, /Fast Refresh/, /React DevTools/, /webpack-hmr/, /__nextjs/, /favicon/];
// Known issue in a foundation file (ui/mac-chrome.tsx, outside this area): HistoryControls calls setState from the
// Navigation API `currententrychange` event, which Next fires inside its history useInsertionEffect on back/forward.
// Reported rather than failed; the fix is to defer that update (queueMicrotask) in HistoryControls.
const knownFoundation = [/useInsertionEffect must not schedule updates/];
const known = new Map();

const failures = [];
let checks = 0;
let current = '';
function fail(message) { failures.push(`${current} :: ${message}`); console.log(`  ✗ ${current} · ${message}`); }
function ok(condition, message) { checks++; if (!condition) fail(message); return condition; }

const browser = await chromium.launch({channel: 'msedge'});

async function newPage(viewport) {
  const context = await browser.newContext({viewport, colorScheme: theme, isMobile: viewport.width < 600, hasTouch: viewport.width < 600, acceptDownloads: true});
  await context.addInitScript(value => { try { localStorage.setItem('academyos.landing-theme', value); } catch {} }, theme);
  const page = await context.newPage();
  page.on('pageerror', error => fail(`page error: ${error.message.split('\n')[0]}`));
  page.on('console', message => {
    if (message.type() !== 'error') return;
    const text = message.text();
    if (noise.some(pattern => pattern.test(text))) return;
    const first = text.split('\n')[0];
    if (knownFoundation.some(pattern => pattern.test(first))) { known.set(first, (known.get(first) || 0) + 1); return; }
    fail(`console error: ${text.split('\n')[0].slice(0, 220)}`);
  });
  page.on('response', response => {
    const url = response.url();
    if (response.status() >= 500 && url.startsWith(base)) fail(`HTTP ${response.status()} ${url.replace(base, '')}`);
  });
  return {context, page};
}

async function open(page, route) {
  // The shared dev server can drop a connection while it recompiles; retry once before failing.
  try { await page.goto(base + route, {waitUntil: 'domcontentloaded', timeout: 120000}); }
  catch { await page.waitForTimeout(3000); await page.goto(base + route, {waitUntil: 'domcontentloaded', timeout: 120000}); }
  // Hydrated: the shell reflects the stored theme and the teacher loader has finished.
  // The server renders the light theme, so also wait for React to attach to the shell before interacting.
  await page.waitForFunction(value => {
    const shell = document.querySelector(`.app-shell[data-theme="${value}"]`);
    return shell && Object.keys(shell).some(key => key.startsWith('__react')) && !document.querySelector('.tr-loading') && document.querySelector('.app-content')?.children.length;
  }, theme, {timeout: 90000});
  await page.waitForTimeout(250);
}

async function noOverflow(page, label) {
  const result = await page.evaluate(() => {
    const scroller = document.querySelector('.app-content-scroll');
    const offenders = [];
    if (scroller) {
      const limit = scroller.getBoundingClientRect().right + 1;
      for (const element of scroller.querySelectorAll('.app-content *')) {
        const box = element.getBoundingClientRect();
        if (!box.width || box.right <= limit) continue;
        // Content inside an intentional horizontal scroller is fine.
        let parent = element.parentElement, scrolls = false;
        while (parent && parent !== scroller) { const style = getComputedStyle(parent); if (/(auto|scroll|hidden|clip)/.test(style.overflowX) && parent.scrollWidth > parent.clientWidth - 1) { scrolls = true; break; } parent = parent.parentElement; }
        if (!scrolls) offenders.push((element.className && typeof element.className === 'string' ? '.' + element.className.trim().split(/\s+/).join('.') : element.tagName.toLowerCase()) + ` (${Math.round(box.right - limit)}px)`);
        if (offenders.length > 3) break;
      }
    }
    return {page: document.documentElement.scrollWidth - innerWidth, pane: scroller ? scroller.scrollWidth - scroller.clientWidth : 0, offenders};
  });
  ok(result.page <= 1 && result.pane <= 1 && !result.offenders.length, `${label}: horizontal overflow page=${result.page}px pane=${result.pane}px ${result.offenders.join(', ')}`);
}

const openDialogs = page => page.locator('dialog[open]');
async function expectDialog(page, label) {
  try { await openDialogs(page).last().waitFor({state: 'visible', timeout: 5000}); return ok(true, label); }
  catch { return ok(false, `${label}: dialog did not open`); }
}
async function closeDialogs(page, how = 'escape') {
  for (let i = 0; i < 4 && await openDialogs(page).count(); i++) {
    if (how === 'backdrop') await page.mouse.click(4, 4);
    else if (how === 'button') await openDialogs(page).last().locator('.modal-head .icon-button').click();
    else await page.keyboard.press('Escape');
    await page.waitForTimeout(260);
  }
  ok(await openDialogs(page).count() === 0, `dialog still open after ${how}`);
}
async function expectToast(page, selector, label) {
  try { await page.locator(selector + '.is-visible').waitFor({state: 'visible', timeout: 4000}); ok(true, label); }
  catch { ok(false, `${label}: no visible toast`); }
}
async function step(label, action) {
  try { await action(); }
  catch (error) { fail(`${label}: ${error.message.split('\n')[0]}`); }
}

/* ---------------- Teacher workspace ---------------- */
async function teacherDesktop() {
  current = `teacher desktop ${theme}`;
  console.log(`\n${current}`);
  const {context, page} = await newPage(viewports.desktop);
  for (const route of teacherRoutes) {
    await step(`load ${route}`, async () => { await open(page, route); await noOverflow(page, route); });
  }

  await step('shell: search, notifications, account, theme, sidebar, history', async () => {
    await open(page, '/teacher');
    await page.keyboard.press('Control+k');
    await expectDialog(page, 'Ctrl+K opens search');
    await page.keyboard.type('attend');
    ok(await page.locator('dialog[open] .tr-search-results a').count() >= 1, 'search shows attendance result');
    // Like Spotlight, the first Escape clears the search field and the second closes the sheet.
    await page.keyboard.press('Escape');
    ok(await page.locator('dialog[open] input').inputValue() === '', 'first Escape clears the field');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(260);
    ok(!await openDialogs(page).count(), 'second Escape closes search');
    await page.locator('.app-global-search button').click();
    await expectDialog(page, 'search trigger opens search');
    await closeDialogs(page, 'backdrop');

    await page.locator('.app-top-actions a[href="/teacher/inbox"]').click();
    await page.waitForURL('**/teacher/inbox');
    ok(true, 'notifications open inbox');

    await page.locator('.app-avatar').click();
    await expectDialog(page, 'account sheet opens');
    ok(await page.locator('dialog[open]').getByText('Exit preview').count() === 1, 'account sheet offers exit');
    await closeDialogs(page, 'button');

    const shell = page.locator('.app-shell');
    const before = await shell.getAttribute('data-theme');
    await page.locator('.mac-appearance').click();
    await page.waitForTimeout(500);
    ok(await shell.getAttribute('data-theme') !== before, 'appearance switch changes theme');
    await page.locator('.mac-appearance').click();
    await page.waitForTimeout(500);

    await page.locator('.app-sidebar').getByRole('button', {name: 'Hide sidebar'}).click();
    ok(await shell.getAttribute('data-sidebar-collapsed') === 'true', 'sidebar control hides sidebar');
    await page.locator('.app-topbar').getByRole('button', {name: 'Show sidebar'}).click();
    ok(await shell.getAttribute('data-sidebar-collapsed') === 'false', 'toolbar control shows sidebar');

    await page.locator('.app-sidebar a[href="/teacher/timetable"]').click();
    await page.waitForURL('**/teacher/timetable');
    await page.locator('.mac-history button[aria-label="Back"]').click();
    await page.waitForURL(url => url.pathname === '/teacher/inbox');
    await page.locator('.mac-history button[aria-label="Forward"]').click();
    await page.waitForURL('**/teacher/timetable');
    ok(true, 'back and forward');
  });

  await step('today: priorities toggle', async () => {
    await open(page, '/teacher');
    const box = page.locator('.tr-check-task').first();
    await box.check();
    ok(await page.locator('.tr-task-item.is-done').count() === 1, 'task marked done');
    await box.uncheck();
  });

  await step('timetable: weeks, session sheet, cover', async () => {
    await open(page, '/teacher/timetable');
    const range = await page.locator('.tr-week-switch > span').textContent();
    await page.getByRole('button', {name: 'Next teaching week'}).click();
    ok(await page.locator('.tr-week-switch > span').textContent() !== range, 'next week changes range');
    await page.getByRole('button', {name: 'This week'}).click();
    await page.locator('.tr-timetable-slot').first().click();
    await expectDialog(page, 'session sheet opens');
    await closeDialogs(page, 'escape');
    await page.getByRole('button', {name: /Accept cover/}).click();
    await expectToast(page, '.tr-toast', 'cover accepted toast');
  });

  await step('attendance: mark, review, finalize, correction', async () => {
    await open(page, '/teacher/attendance');
    const first = page.locator('.tr-attendance-row').nth(4);
    await first.locator('button.is-absent').click();
    ok(await first.locator('button.is-absent[aria-pressed="true"]').count() === 1, 'absent marked');
    await page.getByRole('button', {name: 'Mark remaining present'}).click();
    await expectToast(page, '.tr-toast', 'mark remaining toast');
    await page.getByRole('button', {name: /Review attendance/}).click();
    await expectDialog(page, 'review sheet opens');
    await page.getByRole('button', {name: /Finalize preview/}).click();
    await expectToast(page, '.tr-toast', 'finalize toast');
    ok(await page.locator('.tr-register-heading .tr-badge').textContent().then(text => text.includes('Finalized')), 'register finalized');
    await page.getByRole('button', {name: 'Request correction'}).click();
    await expectDialog(page, 'correction sheet opens');
    await page.locator('dialog[open] textarea').fill('Meera Shah was present; marked absent by mistake.');
    await page.getByRole('button', {name: /Save correction request/}).click();
    await expectToast(page, '.tr-toast', 'correction toast');
    ok(await page.getByRole('button', {name: 'Correction requested'}).isDisabled(), 'correction locked');
  });

  await step('lessons: create, tabs, open plan', async () => {
    await open(page, '/teacher/lessons');
    await page.getByRole('button', {name: /New lesson plan/}).click();
    await expectDialog(page, 'new lesson sheet');
    const dialog = page.locator('dialog[open]');
    await dialog.getByLabel('Lesson title').fill('Decimals on a number line');
    await dialog.getByLabel('Unit').fill('Fractions & decimals');
    await dialog.getByLabel('Learning objective').fill('Place tenths and hundredths on a number line.');
    await dialog.getByLabel('Activities & timing').fill('Warm-up\nNumber line walk\nExit ticket');
    await dialog.getByRole('button', {name: /Save lesson plan/}).click();
    await expectToast(page, '.tr-toast', 'lesson saved toast');
    ok(await page.getByRole('heading', {name: 'Decimals on a number line'}).count() === 1, 'new lesson card shown');
    for (const tab of ['Teaching resources', 'Coverage', 'Lesson plans']) {
      await page.locator('.tr-learning-tabs').getByRole('button', {name: tab}).click();
      ok(await page.locator(`.tr-learning-tabs button[aria-pressed="true"]`).textContent() === tab, `${tab} tab selected`);
    }
    await page.getByRole('button', {name: /Open plan/}).first().click();
    await expectDialog(page, 'open plan sheet');
    await closeDialogs(page, 'escape');
  });

  await step('assignments: create, filter, review and release feedback', async () => {
    await open(page, '/teacher/assignments');
    await page.getByRole('button', {name: /New assignment/}).click();
    await expectDialog(page, 'new assignment sheet');
    const dialog = page.locator('dialog[open]');
    await dialog.getByLabel('Assignment title').fill('Decimal shopping list');
    await dialog.getByLabel('Instructions').fill('Price five items and add the totals with decimals.');
    await dialog.getByRole('button', {name: /Save assignment draft/}).click();
    await expectToast(page, '.tr-toast', 'assignment saved toast');
    await page.locator('.tr-segments').getByRole('button', {name: 'Draft'}).click();
    ok(await page.locator('.tr-assignment-card').count() >= 2, 'draft filter shows drafts');
    await page.locator('.tr-segments').getByRole('button', {name: 'All'}).click();
    await page.getByRole('button', {name: /Review work/}).first().click();
    await expectDialog(page, 'review sheet');
    const review = page.locator('dialog[open]');
    await review.locator('.tr-submission-people button').nth(4).click();
    await review.getByLabel('Assignment score').fill('9');
    await review.getByLabel('Private assignment feedback').fill('Strong visual models.');
    await review.getByRole('button', {name: 'Save feedback draft'}).click();
    await expectToast(page, '.tr-toast', 'feedback toast above sheet');
    ok(await page.locator('.tr-toast').evaluate(element => !element.showPopover || element.matches(':popover-open')), 'toast sits in the top layer above the sheet');
    await review.getByRole('button', {name: /Release feedback preview/}).click();
    await page.locator('dialog[open]').last().getByRole('button', {name: /Confirm preview release/}).click();
    await expectToast(page, '.tr-toast', 'release toast');
    await page.locator('dialog[open]').getByRole('button', {name: /^Done/}).click();
    await page.waitForTimeout(260);
    ok(!await openDialogs(page).count(), 'review sheet closed');
  });

  await step('assessments: complete marks and submit', async () => {
    await open(page, '/teacher/assessments');
    const missing = page.locator('tr.tr-missing').first();
    await missing.locator('select').selectOption('Score');
    await missing.locator('input[type="number"]').fill('15');
    ok(await page.locator('tr.tr-missing').count() === 0, 'missing entry completed');
    await page.getByRole('button', {name: /Review marks/}).click();
    await expectDialog(page, 'marks review sheet');
    await page.getByRole('button', {name: /Submit marks preview/}).click();
    await expectToast(page, '.tr-toast', 'marks submitted toast');
    ok(await page.locator('.tr-assessment-scheme .tr-badge').textContent().then(text => text.includes('Submitted')), 'sheet submitted');
  });

  await step('inbox: read, reply, draft message', async () => {
    await open(page, '/teacher/inbox');
    await page.locator('.tr-message-item').nth(1).click();
    ok(await page.locator('.tr-message-item[aria-pressed="true"] strong i').count() === 0, 'opened message marked read');
    await page.locator('.tr-reply-form textarea').fill('Thank you. Thursday at 15:30 works well.');
    await page.getByRole('button', {name: /Add preview reply/}).click();
    await expectToast(page, '.tr-toast', 'reply toast');
    ok(await page.locator('.tr-message-bubble.reply').count() === 1, 'reply bubble shown');
    await page.getByRole('button', {name: /New class message/}).click();
    await expectDialog(page, 'message sheet');
    const dialog = page.locator('dialog[open]');
    await dialog.getByLabel('Subject').fill('Fractions week');
    await dialog.getByLabel('Message').fill('This week we explore equivalent fractions at home.');
    await dialog.getByRole('button', {name: /Review audience/}).click();
    await dialog.getByRole('button', {name: /Save message draft/}).click();
    await expectToast(page, '.tr-toast', 'draft toast');
    ok(await page.locator('.tr-learning-tabs button[aria-pressed="true"]').textContent().then(text => text.startsWith('Drafts (1)')), 'drafts tab shows draft');
    for (const tab of ['School notices', 'Meetings', 'Conversations']) await page.locator('.tr-learning-tabs').getByRole('button', {name: tab}).click();
    ok(await page.locator('.app-sidebar a[href="/teacher/inbox"] small').count() === 0 && await page.locator('.app-top-actions a[href="/teacher/inbox"] i').count() === 0, 'unread badges clear once messages are read');
  });

  await step('tasks & leave: toggle, request, cancel', async () => {
    await open(page, '/teacher/work');
    await page.locator('.tr-check-task').first().check();
    ok(await page.locator('.tr-task-item.is-done').count() === 1, 'task toggled');
    await page.locator('.tr-learning-tabs').getByRole('button', {name: 'Leave & requests'}).click();
    await page.getByRole('button', {name: /Request leave/}).first().click();
    await expectDialog(page, 'leave sheet');
    await page.locator('dialog[open] textarea').fill('Family wedding out of town.');
    await page.getByRole('button', {name: /Save leave request/}).click();
    await expectToast(page, '.tr-toast', 'leave toast');
    await page.getByRole('button', {name: 'Cancel request'}).click();
    await expectDialog(page, 'cancel sheet');
    await page.getByRole('button', {name: 'Confirm cancellation'}).click();
    ok(await page.locator('.tr-leave-request .tr-badge').first().textContent() === 'Cancelled', 'leave cancelled');
  });

  await step('classes: roster sheet and learner', async () => {
    await open(page, '/teacher/classes?class=6a');
    await expectDialog(page, 'deep-linked class sheet');
    await page.locator('dialog[open] .tr-person-row .text-button').first().click();
    ok(await openDialogs(page).count() === 2, 'learner sheet stacks over roster');
    await closeDialogs(page, 'escape');
    await page.locator('.tr-search input').fill('zzz');
    ok(await page.locator('.tr-empty').count() === 1, 'empty search state');
  });
  await context.close();
}

async function teacherNarrow(kind) {
  current = `teacher ${kind} ${theme}`;
  console.log(`\n${current}`);
  const {context, page} = await newPage(viewports[kind]);
  for (const route of teacherRoutes) await step(`load ${route}`, async () => { await open(page, route); await noOverflow(page, route); });
  if (kind === 'mobile') {
    await step('drawer navigation', async () => {
      await open(page, '/teacher');
      const shell = page.locator('.app-shell');
      await page.locator('.app-nav-toggle').click();
      ok(await shell.getAttribute('data-sidebar-open') === 'true', 'menu opens drawer');
      await page.keyboard.press('Escape');
      ok(await shell.getAttribute('data-sidebar-open') === 'false', 'Escape closes drawer');
      await page.locator('.app-nav-toggle').click();
      await page.locator('.app-nav-scrim').click({position: {x: 370, y: 400}});
      ok(await shell.getAttribute('data-sidebar-open') === 'false', 'scrim closes drawer');
      await page.locator('.app-nav-toggle').click();
      await page.locator('.app-sidebar a[href="/teacher/timetable"]').click();
      await page.waitForURL('**/teacher/timetable');
      ok(await shell.getAttribute('data-sidebar-open') === 'false', 'drawer closes after navigation');
      await page.locator('.tr-day-tabs button').nth(2).click();
      ok(await page.locator('.tr-day-tabs button[aria-pressed="true"]').textContent().then(text => text.startsWith('Wed')), 'day tab selects Wednesday');
      await page.locator('.tr-mobile-day-schedule .icon-button').first().click();
      await expectDialog(page, 'session sheet on phone');
      await closeDialogs(page, 'button');
      await page.locator('.app-global-search button').click();
      await expectDialog(page, 'phone search');
      await closeDialogs(page, 'escape');
    });
  }
  await context.close();
}

/* ---------------- Role previews ---------------- */
const previewContent = [
  'Set up your school', 'Setup and access', 'Today', 'Approvals inbox', 'Visitor log',
  'School timetable', 'Campus operations', 'My day', 'My day', 'My school day', 'Parent home',
  'Enquiry pipeline', 'School timetable', 'Exam datesheets', 'Fee ledger', 'Staff register', 'Circulation desk',
  'Fleet and routes', 'Maintenance work orders', 'Department notices', 'Science labs', 'Rehearsal schedule',
  'Sports & PE', 'Counselling', 'Visit log', 'IT and systems', 'Institutional overview',
];

async function openRole(page, slug) {
  const response = await page.goto(base + '/platform/preview/' + slug, {waitUntil:'domcontentloaded',timeout:90000});
  ok(response?.status() === 200, 'preview returns HTTP 200');
  await page.waitForFunction(()=>{
    const root=document.querySelector('.mac-window, .mac-entry-window');
    return root && Object.keys(root).some(key=>key.startsWith('__react'));
  },null,{timeout:20000});
  await page.getByRole('heading', {name:previewContent[slugs.indexOf(slug)],exact:true}).first().waitFor({state:'visible',timeout:10000});
  ok(await page.locator('.mac-window, .mac-entry-window').count() === 1, 'uses the macOS workspace');
  if (slug === 'access') {
    ok(await page.locator('.mac-entry-window').evaluate(el => {
      const bounds=el.getBoundingClientRect();
      return Math.abs(bounds.left + bounds.width/2 - document.documentElement.clientWidth/2) < 2;
    }), 'account walkthrough is centered');
  } else {
    await page.locator('.day-calendar, .dashboard-heading .dashboard-symbol').first().waitFor();
    const tile = page.locator('.day-metric, .app-summary-strip > div').first();
    await tile.waitFor();
    ok(await tile.evaluate(el => getComputedStyle(el).backgroundImage.includes('gradient')), 'overview has a featured metric');
    if (['school-office','admissions','exams','finance','hr','library','transport'].includes(slug)) {
      ok(await page.locator('.app-summary > .app-summary-strip > div').count() === 4, 'shows the four department metrics');
    }
    ok(await page.locator('.app-summary-strip > div, .day-metric').evaluateAll(cells =>
      cells.every(cell => cell.clientWidth + 1 >= cell.scrollWidth)), 'metric labels and values fit their cards');
  }
  const errors = await page.getByText(/This workflow is outside the sample workspace|Expiry alerts are temporarily unavailable/).all();
  ok(!errors.length, 'all visible registers load');
  await noOverflow(page, slug);
}

async function checkSections(page, slug) {
  if (['director','school-admin','access','subject-teacher','class-teacher'].includes(slug)) return;
  const picker = page.getByRole('combobox', {name:'Jump to section'});
  await picker.waitFor({timeout:5000});
  const sections = await picker.locator('option').evaluateAll(options => options.map(option => option.value));
  const links = await page.locator('.app-sidebar a[href^="#"]').evaluateAll(anchors =>
    Object.fromEntries(anchors.map(anchor => [anchor.dataset.id, anchor.hash.slice(1)])));
  ok(sections.length > 1 && sections.every(id => links[id]), 'section picker follows the visible role navigation');
  // Also check the last section and return to overview. Short sections cannot always scroll to the very top.
  for (const id of [...sections.slice(1), sections[0]]) {
    const target = page.locator('[id="'+links[id]+'"]');
    await target.waitFor({state:'attached',timeout:5000});
    await picker.selectOption(id);
    await page.waitForFunction(targetId => {
      const node = document.getElementById(targetId);
      const pane = node?.closest('.app-content-scroll')?.getBoundingClientRect();
      const bounds = node?.getBoundingClientRect();
      return pane && node.hasAttribute('data-current-register') && bounds.bottom > pane.top && bounds.top < pane.bottom;
    }, links[id], {timeout: 3000});
    ok(await target.evaluate(node => {
      const pane = node.closest('.app-content-scroll').getBoundingClientRect();
      const bounds = node.getBoundingClientRect();
      const toolbar = document.querySelector('.app-topbar').getBoundingClientRect();
      return toolbar.top >= 0 && node.hasAttribute('data-current-register') && bounds.bottom > pane.top && bounds.top < pane.bottom;
    }), id+' is active and in view');
  }
}

async function previewActions(page) {
  current = 'preview workflow checks';
  await step('register a sample school', async () => {
    await openRole(page, 'access');
    await page.getByRole('button', {name: 'Continue', exact: true}).click();
    await page.getByRole('textbox', {name: 'Verification code'}).fill('123456');
    await page.getByRole('button', {name: 'Verify sample email'}).click();
    await page.getByRole('link', {name: 'Open sample workspace'}).click();
    await page.getByRole('heading', {name: 'Setup and access'}).waitFor();
    await page.getByRole('button', {name: 'Your account'}).click();
    const selector = page.getByLabel('Switch dashboard preview');
    ok(await selector.locator('option').count() === slugs.length, 'account switcher lists all roles');
    await selector.selectOption('director');
    await page.waitForURL('**/platform/preview/director');
    await page.locator('.director-overview').waitFor();
  });
  await step('filter Director Today and preserve the campus on detail links', async () => {
    await openRole(page,'director');
    const metrics = page.getByRole('navigation', {name:'Today at a glance'});
    const campus = page.getByRole('combobox', {name:'Campus',exact:true});
    await campus.selectOption('north');
    const attendance = metrics.getByRole('link', {name:/Present or late/});
    await attendance.getByText('59', {exact:true}).waitFor();
    ok((await attendance.getAttribute('href')).includes('campus=north'), 'attendance opens for North campus');
    ok(await page.locator('.day-campuses li').count() === 1, 'one campus is shown');
    await campus.selectOption('');
    await attendance.getByText('117', {exact:true}).waitFor();
  });
  await step('navigate Director sections', async () => {
    await page.locator('.app-sidebar').getByRole('link', {name: 'Classes today', exact: true}).click();
    await page.waitForURL(url=>url.hash==='#director-preview-classes-today');
    ok(await page.locator('.wn-link[aria-current="page"]').getAttribute('aria-label') === 'Classes today', 'Director navigation changes the view');
    await page.getByRole('button', {name:'Live now'}).click();
    ok(await page.locator('.director-periods li').count() === 2, 'Director can filter the period list');
    for (const label of ['Attendance by campus', 'Teacher activity']) {
      await page.locator('.app-sidebar').getByRole('link', {name:label,exact:true}).click();
      await page.locator('.dashboard-heading').getByRole('heading', {name:label,exact:true}).waitFor();
      ok(await page.locator('.director-page > .app-summary-strip > div').count() === 4, label+' has four summary cards');
      await noOverflow(page,label);
    }
  });
  await step('find Board profiles in Director search', async () => {
    await page.getByRole('button',{name:'Search school pages'}).click();
    const search=page.getByRole('dialog',{name:'Search school pages'});
    await search.getByRole('searchbox').fill('board');
    await search.getByRole('link',{name:'Board profiles',exact:true}).click();
    await page.waitForURL(url=>url.hash==='#director-preview-board-profiles');
    await page.getByRole('heading',{level:1,name:'Board profiles'}).waitFor();
    await page.locator('.app-sidebar a[href="#director-preview-board-profiles"][aria-current="page"]').waitFor();
    await page.locator('#board-profiles').getByRole('button',{name:'Approve profile'}).waitFor();
    await noOverflow(page,'Director board profiles');
  });
  await step('follow a transport report from submission to acknowledgement', async () => {
    await page.locator('.app-sidebar').getByRole('link',{name:'Transport incidents',exact:true}).click();
    const inbox = page.locator('#transport-incident-inbox');
    const report = inbox.getByRole('article',{name:'Morning pickup delayed'});
    await report.waitFor();
    const timeline = report.getByRole('list',{name:'Incident timeline'});
    ok((await timeline.innerText()).includes('Reported by Ira Sen'), 'reporter is named');
    const events = await timeline.locator('time').evaluateAll(nodes=>nodes.map(node=>Date.parse(node.dateTime)));
    ok(events.length===4 && events.every((at,i)=>i===0||events[i-1]<at), 'trip, incident and report times are distinct and chronological');
    await report.getByRole('button',{name:'Acknowledge report'}).click();
    await inbox.getByText('No incidents awaiting acknowledgement.').waitFor();
    await inbox.getByRole('button',{name:'All reports'}).click();
    await report.getByText('Reviewed by leadership').waitFor();
    ok((await timeline.innerText()).includes('Acknowledged by Riya Shah'), 'history identifies the reviewer');
    const older = inbox.getByRole('article',{name:'Stop moved to the east gate'});
    await older.getByText('Exact time not recorded').waitFor();
    ok(!(await older.innerText()).includes('Incident occurred'), 'a missing incident time is never inferred from the report');
    await noOverflow(page,'reviewed incidents');
  });
  await step('record a time on a sample transport incident', async () => {
    await openRole(page,'transport');
    await page.getByRole('button',{name:'Routes & stops'}).click();
    await page.getByRole('button',{name:'Route trips'}).first().click();
    await page.getByRole('button',{name:'View trip'}).click();
    const section = page.locator('.trip-incidents');
    await section.getByRole('button',{name:'Report incident'}).click();
    await section.locator('[name=kind]').selectOption('delay');
    await section.locator('[name=title]').fill('Temporary diversion');
    await section.locator('[name=details]').fill('The driver took the east road to avoid traffic.');
    const time = section.locator('[name=occurredAt]');
    await time.fill((await time.getAttribute('min')).slice(0,10)+'T07:53');
    await section.getByRole('button',{name:'Report and alert leadership'}).click();
    const report = section.getByRole('article',{name:'Temporary diversion'});
    await report.getByText('Awaiting leadership review').waitFor();
    ok((await report.innerText()).includes('7:53'), 'staff see the incident time in the school time zone');
  });
  await step('follow an assigned task through completion', async () => {
    await openRole(page,'facilities');
    const work=page.locator('#sample-assigned-work');
    const task=work.locator('article').first();
    const toggle=task.getByRole('checkbox');
    await task.getByText('Overdue',{exact:true}).waitFor();
    ok(await task.locator('time').count()===2,'open work shows when it was assigned and when it is due');
    await toggle.check();
    await task.getByText('Completed',{exact:true}).waitFor();
    ok(await task.locator('time').count()===3,'finished work includes a completion time');
    ok((await work.innerText()).includes('2 of 3 still open'),'summary updates after completion');
    await toggle.uncheck();
    await task.getByText('Overdue',{exact:true}).waitFor();
    ok(await task.locator('time').count()===2,'reopening the task removes the completion time');
  });
  await step('check a visitor out', async () => {
    await openRole(page, 'school-office');
    const visitors = page.locator('.app-summary-strip > div').filter({hasText:'Visitors on site'});
    await visitors.getByText('2',{exact:true}).waitFor();
    await page.getByRole('button', {name: 'Check out Priya Sen'}).click();
    await page.getByRole('dialog').getByRole('button', {name: 'Check out', exact: true}).click();
    await visitors.getByText('1',{exact:true}).waitFor();
    await page.getByRole('button', {name: 'Visit history', exact: true}).click();
    await page.getByRole('heading', {name: 'Priya Sen', exact: true}).waitFor();
    await page.getByRole('button', {name: /^On campus/}).click();
    ok(!(await page.getByRole('heading', {name: 'Priya Sen', exact: true}).count()), 'checking out moves the visitor to history');
  });
  await step('edit HR sample records without writing to the school', async () => {
    await openRole(page,'hr');
    const dialog=page.getByRole('dialog');
    async function openEditor(link,button) {
      await page.getByRole('link',{name:link+' for Maya Rao',exact:true}).click();
      await page.getByRole('button',{name:button,exact:true}).click();
    }
    await openEditor('Documents','Add document');
    await dialog.locator('select[name="kind"]').selectOption('certification');
    await dialog.locator('[name="title"]').fill('Sample training');
    await dialog.locator('[name="expiresOn"]').fill('2026-12-18');
    await dialog.getByRole('button',{name:'Save document'}).click();
    await page.getByRole('heading',{name:'Sample training'}).waitFor();
    await openEditor('Appraisals','New appraisal');
    await dialog.locator('[name="startsOn"]').fill('2026-11-01');
    await dialog.locator('[name="endsOn"]').fill('2026-11-30');
    await dialog.getByRole('button',{name:'Save draft'}).click();
    await page.getByRole('list',{name:'Staff appraisals'}).waitFor();
    await openEditor('Exits','Record exit');
    await dialog.locator('[name="lastWorkingOn"]').fill('2026-12-15');
    await dialog.getByRole('button',{name:'Save checklist'}).click();
    await page.getByRole('list',{name:'Staff exit records'}).waitFor();
    await page.reload({waitUntil:'domcontentloaded'});
    await page.getByRole('heading',{name:'Staff documents',exact:true}).waitFor();
    ok(await page.getByRole('heading',{name:'Sample training'}).count()===0,'HR sample changes reset on reload');
  });
  await step('review sample transport expiries and filter by campus', async () => {
    await openRole(page,'transport');
    await page.getByRole('button',{name:'Review expiries'}).click();
    const rows=page.getByRole('list',{name:'Transport expiry reminders'}).getByRole('listitem');
    await rows.nth(1).waitFor();
    ok(await rows.count()===2,'shows the sample driver licence and vehicle certificate');
    await page.getByLabel('Compliance campus').selectOption('c2');
    await page.getByText('No upcoming or overdue dates.',{exact:false}).waitFor();
  });
  await step('publish a sample datesheet', async () => {
    await openRole(page, 'exams');
    await page.getByRole('button', {name: 'Publish Mathematics term assessment'}).click();
    await page.getByRole('dialog').getByRole('button', {name: 'Publish to calendar', exact: true}).click();
    await page.getByText('Exam published.', {exact: false}).waitFor();
    await page.locator('.app-summary-strip > div').filter({hasText:'Exams still in draft'}).getByText('0',{exact:true}).waitFor();
    await page.reload({waitUntil:'domcontentloaded'});
    await page.getByRole('button', {name: 'Publish Mathematics term assessment'}).waitFor();
  });
  await step('navigate School Admin pages with one title per page', async () => {
    await openRole(page,'school-admin');
    const actions=page.getByRole('complementary',{name:'School details and actions'});
    for (const id of ['overview','operations']) {
      if (id==='operations') {
        await page.locator('.app-sidebar a[href="#setup-operations"]').click();
        await actions.locator('.app-context-links').waitFor();
      }
      await actions.getByRole('link',{name:'School profile'}).waitFor();
      ok(await actions.getByRole('link',{name:'Register a school'}).count()===0,id+' excludes new school registration');
      ok(await actions.getByRole('link',{name:'Continue school setup'}).count()===1,id+' keeps unfinished setup accessible');
    }
    for (const id of ['people','campuses','departments','school','academics','board-profiles','teacher-allocations','academic-publications','timetable','branding']) {
      await page.locator('.app-sidebar a[href="#setup-'+id+'"]').click();
      await page.locator('.app-sidebar a[href="#setup-'+id+'"][aria-current]').waitFor();
      if (id==='board-profiles') await page.locator('#board-profiles').getByRole('button',{name:'Edit profile'}).waitFor();
      if (id==='teacher-allocations') await page.locator('#teacher-allocations').waitFor();
      if (id==='academic-publications') await page.locator('#academic-publications .yp-panel').waitFor();
      ok(await page.locator('.app-content h1').count() === 1, id+' has a single title');
      await page.locator('.dashboard-heading .dashboard-symbol svg').waitFor();
      await noOverflow(page,id);
    }
  });
  await step('assign a class teacher in School Admin and review the updated roster', async () => {
    await openRole(page,'school-admin');
    await page.getByRole('button',{name:'Invite staff',exact:true}).click();
    const form=page.getByRole('dialog',{name:'Invite a teammate'});
    await form.getByLabel('Teammate name').fill('Leela Patel');
    await form.getByLabel('Teammate email').fill('leela@greenfield.example');
    await form.locator('.invite-teaching summary').click();
    const campus=form.getByRole('combobox',{name:'Campus',exact:true});
    const group=form.getByRole('combobox',{name:'Class teacher of'});
    await campus.selectOption('c1');
    ok((await group.locator('option').allTextContents()).some(label=>label.includes('Grade 6 A')&&label.includes('Maya Rao')), 'current class teacher is visible');
    await group.selectOption('6a');
    const confirm=form.getByRole('checkbox',{name:/Replace Maya Rao/});
    await confirm.check();
    await campus.selectOption('c2');
    ok(await group.inputValue()===''&&await group.locator('option[value="6a"]').count()===0, 'changing campus clears an incompatible class');
    await group.selectOption('8a');
    ok(!await confirm.isChecked(), 'confirmation does not carry over to another class');
    const send=form.getByRole('button',{name:'Prepare invitation'});
    await send.click();
    await form.getByRole('alert').filter({hasText:'Confirm the change'}).waitFor();
    await confirm.check();
    await send.click();
    await form.waitFor({state:'hidden'});
    const bell=page.getByRole('button',{name:'Workspace activity'});
    const notices=page.getByRole('dialog',{name:'Notifications'});
    await bell.click();
    await notices.locator('[data-seen="false"]').filter({hasText:'Leela Patel'}).locator('time').waitFor();
    await page.keyboard.press('Escape');
    await notices.waitFor({state:'hidden'});
    await bell.click();
    await notices.locator('[data-seen="true"]').filter({hasText:'Leela Patel'}).waitFor();
    await page.keyboard.press('Escape');
    await notices.waitFor({state:'hidden'});
    await page.locator('.app-sidebar a[href="#setup-people"]').click();
    const card=page.getByRole('article',{name:'Grade 8 A',exact:true});
    await card.locator('.wc-lead').getByText('Leela Patel').waitFor();
    await card.locator('.wc-subjects').getByText('Maya Rao').waitFor();
    await card.getByRole('list',{name:'Class roster'}).getByText('Diya Rao').waitFor();
    await card.getByRole('button',{name:'Edit class'}).click();
    const editor=page.getByRole('dialog');
    await editor.getByLabel('Room (optional)').fill('Room 205');
    await editor.getByRole('button',{name:'Save changes'}).click();
    await card.getByText('Room 205').waitFor();
  });
  await step('switch students and acknowledge a notice', async () => {
    await openRole(page,'guardian');
    await page.getByLabel('Switch student').selectOption('s2');
    await page.getByText('Algebra practice', {exact:true}).click();
    await page.getByText('Solve questions 1–6', {exact:false}).waitFor();
    await page.getByText('Winter concert arrangements', {exact:true}).click();
    await page.getByRole('button', {name:'Acknowledge notice', exact:true}).click();
    await page.getByText('Acknowledged', {exact:false}).first().waitFor();
  });
  await step('keep teacher tasks in sync with the overview', async () => {
    await openRole(page,'subject-teacher');
    const open=page.locator('.app-summary-strip > div').filter({hasText:'Open tasks'});
    await open.getByText('3',{exact:true}).waitFor();
    await page.locator('.app-sidebar [href="#sample-work"]').click();
    await page.getByRole('checkbox',{name:'Complete Review fraction practice'}).check();
    await page.getByText('1 of 3 tasks complete',{exact:true}).waitFor();
    await page.locator('.app-sidebar [href="#sample-today"]').click();
    await open.getByText('2',{exact:true}).waitFor();
    const task=page.locator('.tr-connected-task').filter({hasText:'Review fraction practice'});
    ok((await task.innerText()).includes('Completed'),'task status updates after returning to My day');
    ok((await task.innerText()).includes('8 Dec 2026'),'task deadline follows the sample school day');
  });
  await step('open teacher attendance without leaving the preview', async () => {
    await openRole(page,'subject-teacher');
    await page.getByRole('link',{name:'Attendance',exact:true}).first().click();
    await page.waitForURL(url=>url.hash==='#sample-attendance');
    await page.getByRole('heading',{name:'Attendance',exact:true}).waitFor();
    await page.getByRole('link',{name:'Open register',exact:true}).first().click();
    await page.getByRole('combobox',{name:'Attendance for Aarav Mehta'}).selectOption('Present');
    await page.getByRole('button',{name:'Review attendance',exact:true}).click();
    await page.getByRole('button',{name:'Finalize attendance',exact:true}).click();
    await page.getByText('Finalized',{exact:true}).first().waitFor();
  });
}

async function previews(kind) {
  const {context,page} = await newPage(viewports[kind]);
  await page.route('**/api/**', route=>{
    const pathname=new URL(route.request().url()).pathname;
    if (['staff','workspace','teacher','family','account','invitations'].includes(pathname.split('/')[2])) {
      fail('preview attempted a signed-in request: '+pathname);
      return route.abort();
    }
    return route.continue();
  });
  for (const slug of slugs) {
    current = 'preview '+slug+' '+kind+' '+theme;
    await step('load and navigate',async () => {
      await openRole(page,slug);
      await checkSections(page,slug);
    });
  }
  if(kind==='desktop') await previewActions(page);
  if(kind==='mobile') {
    current='preview drawer on mobile';
    await step('navigate with the Director drawer',async ()=>{
      await openRole(page,'director');
      await page.getByRole('button',{name:'Open sidebar'}).click();
      const shell=page.locator('.workspace-navigation-shell');
      ok(await shell.getAttribute('data-sidebar-open')==='true','drawer opens');
      await page.locator('.app-sidebar').getByRole('link',{name:'Classes today',exact:true}).click();
      ok(await shell.getAttribute('data-sidebar-open')==='false','drawer closes after selecting a view');
      await noOverflow(page,'after drawer navigation');
    });
  }
  await context.close();
}
const started = Date.now();
if (only !== 'previews') { await teacherDesktop(); await teacherNarrow('tablet'); await teacherNarrow('mobile'); }
if (only !== 'teacher') { await previews('desktop'); await previews('tablet'); await previews('mobile'); }
await browser.close();

console.log(`\n${checks} checks · ${failures.length} failures · ${Math.round((Date.now() - started) / 1000)}s`);
if (known.size) console.log('Known foundation console errors (not counted): ' + [...known].map(([text, count]) => `${text} ×${count}`).join('; '));
if (failures.length) {
  console.log('\nFAILURES\n' + [...new Set(failures)].join('\n'));
  process.exitCode = 1;
}
