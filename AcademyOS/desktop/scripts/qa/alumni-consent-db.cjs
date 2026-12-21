// In-memory PostgreSQL. Set PGLITE_MODULE to an installed @electric-sql/pglite.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { PGlite } = require(process.env.PGLITE_MODULE || '@electric-sql/pglite');

const sql = name => readFileSync(join(__dirname, '../../supabase', name + '.sql'), 'utf8').replaceAll('\r\n', '\n');
const migration = name => sql('migrations/' + name);
const uuid = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const email = n => 'user' + n + '@example.test';
const db = new PGlite();
const rows = async (query, args = []) => (await db.query(query, args)).rows;
const rpc = async (name, args) => (await rows('select public.academyos_' + name + '(' +
  args.map((_, i) => '$' + (i + 1)).join(',') + ') result', args))[0].result;
const deny = (promise, code = '42501') => assert.rejects(promise, error => {
  assert.equal(error.code, code, error.message);
  return true;
});

// Use the app's actual tables and rollover logic without unrelated portal dependencies.
function definition(source, name, kind = 'table') {
  const start = source.search(new RegExp('create ' + kind + ' (?:if not exists )?public\\.academyos_' + name + ' *\\('));
  const end = kind === 'table' ? '\n);' : '$$;';
  const index = source.indexOf(end, start);
  assert.ok(start >= 0 && index > start, name);
  return source.slice(start, index + end.length);
}
async function install() {
  await db.exec(BOOTSTRAP);
  await db.exec(definition(sql('schema'), 'workspaces'));
  await db.exec(definition(sql('invitations'), 'invitations'));
  await db.exec(definition(migration('20261126004114_connected_admissions'), 'admissions'));
  await db.exec(definition(migration('20261126021900_shared_approvals'), 'approval_campuses', 'function'));
  for (const name of ['transfer_today', 'placement'])
    await db.exec(definition(migration('20261212010000_student_transfers'), name, 'function'));
  for (const [file, until] of [
    ['20261126001046_connected_family_portals', 'create index academyos_attendance_student_period'],
    ['20261204050000_admissions_family_onboarding', 'create function public.academyos_admissions_family_invite_ready'],
    ['20261215010000_student_rollover', 'create function public.academyos_rollover_summary'],
  ]) {
    const source = migration(file);
    assert.ok(source.includes(until));
    await db.exec(source.slice(0, source.indexOf(until)) + 'commit;');
  }
  await db.exec(migration('20261202200000_alumni_outreach'));
  await db.exec(migration('20261202210000_alumni_mentoring'));
}
const BOOTSTRAP = `
  create role anon; create role authenticated; create role service_role bypassrls;
  create schema auth;
  create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
  create table academyos_timezone_names(name text primary key);
  insert into academyos_timezone_names values('Asia/Kolkata');
  create function academyos_attach_change_feed(text) returns void language sql as 'select';
`;

async function seedSchool(n) {
  const ids = ['graduate', 'active', 'pending'];
  const members = ['north', 'south', 'teacher'].map((id, i) => ({
    id, name: id, status: 'Active', email: email(i + 4), role: i === 2 ? 'Teacher' : 'Alumni & Outreach',
  }));
  const slug = 'school-' + n;
  const config = {
    version: 1, members, school: { slug, name: slug, timezone: 'Asia/Kolkata' },
    academic: { name: '2023-24', grades: ['Grade 12'] },
    brand: { studentPortal: true, parentPortal: true, studentPortalMinGrade: 6 },
    campuses: [
      { id: 'north', name: 'North', staffIds: ['north', 'teacher'], studentIds: ids },
      { id: 'south', name: 'South', staffIds: ['south'], studentIds: [] },
    ],
    classes: [{ id: 'twelve', grade: 'Grade 12', section: 'A', campusId: 'north', studentIds: ids, seatCapacity: 20 }],
    students: ids.map(id => ({ id, name: id === 'graduate' ? 'Asha Rao' : id, grade: 'Grade 12', admissionNo: 'private-SR-' + id })),
  };
  const next = { name: '2024-25', start: '2024-04-01', end: '2025-03-31' };
  const choices = ids.map(studentId => ({ studentId, sourceId: 'twelve', action: studentId === 'active' ? 'retain' : 'graduate',
    destinationId: studentId === 'active' ? 'twelve' : null }));
  const plan = await rpc('plan_rollover', [config, JSON.stringify(choices), next.name]);
  const rolled = await rpc('rollover_config', [config, JSON.stringify(plan), next]);
  await rows('insert into academyos_workspaces(id,owner_id,slug,school_name,configuration) values($1,$2,$3,$3,$4)',
    [uuid(n), uuid(3), slug, rolled]);
  for (const [i, m] of members.entries()) {
    await rows(`insert into academyos_invitations(workspace_id,member_id,email,name,role,user_id,status)
      values($1,$2,$3,$2,$4,$5,'accepted')`, [uuid(n), m.id, m.email, m.role, uuid(i + 4)]);
  }
  await rows(`insert into academyos_student_rollovers(id,workspace_id,status,prior_year,name,starts_on,ends_on,source_snapshot,decisions,applied_revision)
    values($1,$2,'applied','2023-24',$3,$4,$5,$6,$7,1)`, [uuid(20 + n), uuid(n), next.name, next.start, next.end, config, JSON.stringify(plan)]);
  for (const id of ids) await rows(`insert into academyos_student_rollover_events(workspace_id,batch_id,student_id,actor_id,actor_name,action)
    values($1,$2,$3,$4,'Owner','apply')`, [uuid(n), uuid(20 + n), id, uuid(3)]);
}
async function seed() {
  for (let i = 3; i <= 11; i++) await rows('insert into auth.users values($1,$2,now())', [uuid(i), email(i)]);
  await seedSchool(1);
  await seedSchool(2);
  for (const [actor, school, student] of [[7, 1, 'graduate'], [8, 1, 'graduate'], [9, 1, 'active'], [10, 1, 'pending'], [11, 2, 'graduate']]) {
    await rows(`insert into academyos_family_links(id,workspace_id,student_id,role,email,user_id,approved_by,accepted_at,consent_version)
      values($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [uuid(100 + actor), uuid(school), student, actor === 8 ? 'guardian' : 'student',
      email(actor), actor === 10 ? null : uuid(actor), uuid(3), actor === 10 ? null : new Date(), actor === 10 ? null : 'v1']);
  }
}

const link = uuid(107);
const account = (action = 'read', id = null, expected = null, actor = 7, address = email(actor)) =>
  rpc('alumni_consent', [uuid(actor), address, action, id, expected]);
const north = [uuid(1), 1, uuid(4), 'north', 'north'];
const directory = (scope = north, query = '') => rpc('read_alumni', [...scope, 'directory', query, 0]);
const mentors = () => rpc('find_alumni_mentors', [...north, '', 0]);
const mentoring = () => rpc('read_alumni_mentoring', [...north, 'all', 0]);
const match = (n, mentor) => rpc('save_alumni_mentoring', [...north, uuid(n), 0, 'Requester', 'Topic', '', 'matched', mentor]);
const details = { name: 'Legacy Person', email: email(7), batch: 2022, phone: '1234567890', occupation: 'Legacy role', organisation: '', city: 'Legacy City' };
const save = (id, expected = 0, archive = false) => rpc('save_alumni_person', [...north, id, expected, details, archive]);
const academics = async () => ({
  schools: await rows('select * from academyos_workspaces order by id'),
  batches: await rows('select * from academyos_student_rollovers order by id'),
  events: await rows('select * from academyos_student_rollover_events order by id'),
});
async function check() {
  await install();
  await seed();
  // Upgrade a real pre-consent match, using the original staff RPCs.
  await save(uuid(30));
  await match(33, uuid(30));
  assert.equal((await mentoring()).requests[0].mentor.name, details.name);
  const before = await academics();
  await db.exec(migration('20261215060000_alumni_consent'));
  for (const role of ['anon', 'authenticated', 'service_role']) {
    await db.exec('set role ' + role);
    if (role !== 'service_role') await deny(account());
    await deny(rpc('eligible_alumni', [uuid(7), email(7)]));
    for (const table of ['academyos_alumni_consents', 'academyos_alumni_consent_events']) {
      await deny(rows('select * from ' + table));
      await deny(rows('delete from ' + table));
    }
    await db.exec('reset role');
  }
  // A student marked graduated without a matching applied decision is ineligible.
  await db.exec('begin');
  await rows("update academyos_student_rollovers set status='approved' where workspace_id=$1", [uuid(1)]);
  await db.exec('set local role service_role');
  assert.deepEqual((await account()).choices, []);
  await deny(account('opt_in', link, 0));
  await db.exec('rollback');

  await db.exec('set role service_role');
  assert.deepEqual(await account('available'), { available: true });
  await deny(account('opt_in', link, null), '22023');
  await deny(account('opt_in', link, 0, 7, ''), '42501');
  const initial = await account();
  assert.equal(initial.choices.length, 1);
  const choice = initial.choices[0];
  assert.equal(choice.link, link);
  assert.equal(choice.status, 'not_joined');
  assert.equal(choice.canJoin, true);
  assert.equal(choice.revision, 0);
  assert.equal(choice.batch, 2024);
  assert.deepEqual(choice.history, []);
  assert.doesNotMatch(JSON.stringify(initial), /private-SR|school-2/);
  for (const actor of [4, 8, 9, 10]) {
    assert.deepEqual(await account('available', null, null, actor), { available: false });
    assert.deepEqual((await account('read', null, null, actor)).choices, []);
    await deny(account('opt_in', uuid(100 + actor), 0, actor));
  }
  await deny(account('opt_in', link, 0, 8));
  await deny(account('opt_in', link, 0, 7, email(8)));
  await deny(account('opt_in', uuid(111), 0));
  await deny(directory([uuid(1), 1, uuid(6), 'teacher', 'north']));
  await deny(directory([uuid(1), 1, uuid(5), 'south', 'north']));
  const legacy = await directory();
  assert.equal(legacy.counts.alumni, 1);
  assert.equal(legacy.counts.optedIn, 0);
  assert.doesNotMatch(JSON.stringify(legacy), /user7|1234567890/);
  assert.deepEqual((await directory(north, details.email)).people, []);
  assert.deepEqual((await directory(north, details.phone)).people, []);
  assert.deepEqual((await mentors()).mentors, []);
  await deny(match(35, uuid(30)), '22023');
  const joined = await account('opt_in', link, 0);
  assert.equal(joined.choices[0].status, 'opted_in');
  assert.equal(joined.choices[0].revision, 1);
  assert.equal(joined.choices[0].history.length, 1);
  assert.deepEqual(await account('opt_in', link, 0), joined);
  assert.deepEqual(await account('opt_in', link, 1), joined);
  const list = await directory();
  assert.equal(list.counts.alumni, 1);
  assert.equal(list.counts.optedIn, 1);
  assert.equal(list.people.length, 1);
  const person = list.people[0];
  assert.notEqual(person.id, uuid(30));
  assert.equal(person.name, 'Asha Rao');
  assert.equal(person.email, email(7));
  assert.ok(Number.isFinite(Date.parse(person.consentAt)));
  assert.equal(Date.parse(person.consentAt), Date.parse(joined.choices[0].changedAt));
  assert.doesNotMatch(JSON.stringify(list), /studentId|private-SR|Legacy|1234567890|Grade 12/);
  assert.equal((await directory([uuid(1), 1, uuid(5), 'south', 'south'])).counts.alumni, 0);
  assert.equal((await directory([uuid(2), ...north.slice(1)])).counts.alumni, 0);
  assert.equal((await account('read', null, null, 11)).choices[0].status, 'not_joined');
  assert.equal((await mentors()).mentors[0].id, person.id);
  await match(34, person.id);
  assert.equal((await mentoring()).requests.find(r => r.id === uuid(34)).mentor.name, 'Asha Rao');
  await deny(save(person.id, person.revision));
  await deny(save(person.id, person.revision, true));
  await deny(rpc('save_alumni_person', [uuid(1), 1, uuid(5), 'south', 'north', person.id, person.revision, details, true]));
  await deny(account('withdraw', link, 1, 11));
  const left = await account('withdraw', link, 1);
  assert.equal(left.choices[0].status, 'withdrawn');
  assert.equal(left.choices[0].revision, 2);
  assert.deepEqual(await account('withdraw', link, 1), left);
  await deny(account('opt_in', link, 0), '40001');
  await deny(save(uuid(31)));
  assert.equal((await directory()).counts.alumni, 0);
  assert.equal((await directory()).counts.optedIn, 0);
  assert.deepEqual((await directory()).people, []);
  assert.deepEqual((await mentors()).mentors, []);
  await deny(match(32, person.id), '22023');
  const prior = (await mentoring()).requests;
  assert.equal(prior.length, 2);
  assert.doesNotMatch(JSON.stringify(prior.map(r => r.mentor)), /Asha Rao|Legacy|2024|2022|user7/);

  await account('opt_in', link, 2);
  const rejoined = await directory();
  assert.equal(rejoined.counts.alumni, 1);
  // A replacement portal link for the same graduate must still display
  // the original opt-in and be able to withdraw it without a fresh opt-in.
  await db.exec('reset role; begin');
  await rows('update academyos_family_links set revoked_at=now() where id=$1', [link]);
  await rows(`insert into academyos_family_links(id,workspace_id,student_id,role,email,user_id,accepted_at,consent_version)
    select $1,workspace_id,student_id,role,email,user_id,now(),consent_version from academyos_family_links where id=$2`, [uuid(112), link]);
  await db.exec('set local role service_role');
  const relinked = (await account()).choices[0];
  assert.equal(relinked.link, uuid(112));
  assert.equal(relinked.status, 'opted_in');
  assert.equal((await account('withdraw', relinked.link, 3)).choices[0].status, 'withdrawn');
  await db.exec('rollback; set role service_role');
  await deny(account('withdraw', link, 1), '40001');
  await db.exec('reset role');
  await rows('update academyos_family_links set revoked_at=now() where id=$1', [link]);
  await db.exec('set role service_role');
  const changedEmail = 'new-address@example.test';
  assert.deepEqual(await account('available', null, null, 7, changedEmail), { available: true });
  const revoked = (await account('read', null, null, 7, changedEmail)).choices[0];
  assert.equal(revoked.link, link);
  assert.equal(revoked.canJoin, false);
  assert.equal(revoked.history.length, 3);
  const final = (await account('withdraw', link, 3, 7, changedEmail)).choices[0];
  assert.equal(final.status, 'withdrawn');
  assert.equal(final.history.length, 4);
  assert.doesNotMatch(JSON.stringify(final), /user7|Asha Rao|private-SR|new-address/);
  await deny(account('opt_in', link, 4));
  assert.equal((await directory()).counts.alumni, 0);
  await db.exec('reset role');
  assert.deepEqual(await academics(), before);
  const log = await rows('select * from academyos_alumni_consent_events order by id');
  assert.deepEqual(log.map(r => r.action), ['opt_in', 'withdraw', 'opt_in', 'withdraw']);
  assert.equal(log[0].superseded_person_id, uuid(30));
  log.forEach((r, index) => {
    assert.equal(r.revision, index + 1);
    assert.equal(r.actor_id, uuid(7));
    assert.equal(r.workspace_id, uuid(1));
    assert.equal(r.campus_id, 'north');
    assert.equal(r.student_id, 'graduate');
    assert.equal(r.link_id, link);
    assert.equal(r.person_id, index < 2 ? person.id : rejoined.people[0].id);
    assert.equal(r.purpose, 'events_and_mentoring_v1');
    assert.equal(final.history.at(-index - 1).action, r.action);
    assert.equal(Date.parse(final.history.at(-index - 1).at), r.occurred_at.getTime());
  });
  console.log('Alumni consent passed: verified graduates, isolation, independent records, withdrawal, mentoring, retries and audit history.');
}

check().catch(error => {
  console.error(error.message, error.where || '', error.detail || '', error.stack?.slice(-400));
  process.exitCode = 1;
}).finally(() => db.close());
