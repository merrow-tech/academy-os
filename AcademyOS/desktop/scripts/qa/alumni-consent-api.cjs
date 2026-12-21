// Run locally with Node. No external sign-in, email or database calls.
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const ts = require('typescript');
const {NextRequest} = require('next/server');

function load(file, modules = {}) {
  const source = readFileSync(join(__dirname, '../../src', file + '.ts'), 'utf8');
  const {outputText} = ts.transpileModule(source, {
    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022},
  });
  const exports = {};
  new Function('require', 'exports', outputText)(name => {
    if (name === 'server-only') return {};
    if (name === 'next/server') return require(name);
    return modules[name] ?? {};
  }, exports);
  return exports;
}

const origin = 'https://school.example.test';
const link = '00000000-0000-4000-8000-000000000001';
const verified = {id: 'graduate', email: 'Graduate@example.test', email_confirmed_at: '2026-04-01', app_metadata: {}};
const change = {action: 'opt_in', link, revision: 0};
let user = null, blocked = false, linked = true, dbError = null;
const calls = [], filters = {};
const db = {
  from(table) {
    assert.equal(table, 'academyos_visible_family_links');
    return {
      select() {return this;},
      eq(key, value) {filters[key] = value; return this;},
      is(key, value) {filters[key] = value; return this;},
      not(key, op, value) {filters[key] = [op, value]; return this;},
      maybeSingle() {return {data: linked ? {workspace_id: 'school'} : null};},
    };
  },
  rpc(name, args) {
    assert.equal(name, 'academyos_alumni_consent');
    calls.push(args);
    return {data: args.p_action === 'available' ? {available: true} : {choices: []}, error: dbError};
  },
};
const reply = load('server/http/reply');
const {GET, POST} = load('app/api/account/alumni-consent/route', {
  '@/features/account/server/account-onboarding': load('features/account/server/account-onboarding'),
  '@/features/family-portal/lib/family-portals': load('features/family-portal/lib/family-portals'),
  '@/shared/lib/ids': load('shared/lib/ids'),
  '@/server/http/request-origin': load('server/http/request-origin'),
  '@/server/http/reply': reply,
  '@/server/http/failure': load('server/http/failure', {
    './reply': reply, '@/server/tenancy/family-access': {familyStorageMissing: () => false},
  }),
  '@/server/supabase/server': {serverSupabase: () => ({auth: {getUser: () => ({data: {user}})}})},
  '@/server/supabase/admin': {adminSupabase: () => db},
  '@/features/admin/server/tenant-access': {tenantWriteCheck: school => {
    assert.equal(school, 'school');
    return blocked ? {error: 'School closed', status: 403} : null;
  }},
});
const url = origin + '/api/account/alumni-consent';
const post = (body, from = origin) => POST(new NextRequest(url, {
  method: 'POST', headers: {origin: from}, body: JSON.stringify(body),
}));

async function check() {
  assert.equal((await GET(new NextRequest(url))).status, 401);
  user = {...verified, email_confirmed_at: null};
  assert.equal((await post(change)).status, 401);
  user = verified;
  assert.equal((await post(change, 'https://other.example.test')).status, 403);
  for (const body of [null, {...change, action: 'read'}, {...change, revision: -1}, {...change, revision: 0.1},
    {...change, link: 'invalid'}, {...change, email: 'other@example.test'}, {...change, campus: 'south'},
    {...change, p_actor: 'staff'}]) assert.equal((await post(body)).status, 400);
  assert.equal(calls.length, 0);
  const available = await GET(new NextRequest(url + '?availability=1'));
  assert.deepEqual(await available.json(), {available: true});
  assert.equal(calls.at(-1).p_action, 'available');
  const read = await GET(new NextRequest(url + '?action=withdraw&link=' + link));
  assert.equal(read.headers.get('cache-control'), 'private, no-store');
  assert.equal(calls.at(-1).p_action, 'read');
  assert.equal((await post(change)).status, 200);
  assert.deepEqual(filters, {
    id: link, user_id: verified.id, email: 'graduate@example.test', role: 'student',
    revoked_at: null, accepted_at: ['is', null],
  });
  assert.deepEqual(calls.at(-1), {
    p_actor: verified.id, p_email: 'graduate@example.test', p_action: 'opt_in', p_link: link, p_expected: 0,
  });
  blocked = true;
  assert.equal((await post(change)).status, 403);
  linked = false;
  assert.equal((await post(change)).status, 403);
  assert.equal(calls.length, 3);
  const withdraw = {...change, action: 'withdraw', revision: 1};
  assert.equal((await post(withdraw)).status, 200);
  assert.equal(calls.at(-1).p_action, 'withdraw');
  for (const [code, status] of [['40001', 409], ['42501', 403], ['23505', 409], ['unknown', 503]]) {
    dbError = {code, message: 'private details'};
    const result = await post(withdraw);
    assert.equal(result.status, status);
    assert.doesNotMatch(await result.text(), /private details/);
  }
  console.log('PASS alumni API identity, origin, no-store, write validation, withdrawal and error handling');
}
check().catch(error => {console.error(error); process.exitCode = 1;});
