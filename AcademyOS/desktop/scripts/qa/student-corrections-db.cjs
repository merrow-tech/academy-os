// In-memory PostgreSQL, no Supabase connection. Run from desktop with PGLITE_MODULE
// pointing to @electric-sql/pglite, as for scripts/student-transfers-review.cjs.
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {PGlite} = require(process.env.PGLITE_MODULE || '@electric-sql/pglite');

const sql = name => readFileSync(join(__dirname,'../../supabase',name+'.sql'),'utf8').replaceAll('\r\n','\n');
const migration = name => sql('migrations/'+name);
const uuid = n => '00000000-0000-4000-8000-'+String(n).padStart(12,'0');

// Only import the unrelated tables/functions needed by the register migrations.
function definition(source, name, kind='table') {
  const start = source.search(new RegExp('create '+kind+' (?:if not exists )?public\\.academyos_'+name+' *\\('));
  assert.ok(start >= 0, name);
  const end = kind==='table' ? '\n);' : '$$;';
  const index = source.indexOf(end,start);
  assert.ok(index > start,name);
  return source.slice(start,index+end.length);
}
async function install(db) {
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users(id uuid primary key);
    create schema storage;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(bucket_id text,name text,metadata jsonb);
    create table academyos_timezone_names(name text primary key);
    insert into academyos_timezone_names values('Asia/Kolkata');
    create table academyos_student_leave_requests(workspace_id uuid,student_id text,status text,starts_on date,ends_on date);
    create table academyos_library_loans(workspace_id uuid,student_id text,returned_at timestamptz);
    create table academyos_care_alerts(workspace_id uuid,student_id text,withdrawn_at timestamptz);
    create table academyos_health_profiles(workspace_id uuid,student_id text);
    create table academyos_counselling_cases(workspace_id uuid,student_id text);
    create table academyos_hostel_assignments(workspace_id uuid,student_id text,released_at timestamptz);
    create table academyos_pickup_permissions(workspace_id uuid,student_id text,revoked_at timestamptz,expires_on date);
    create table academyos_transport_allocations(workspace_id uuid,student_id text);
    create table academyos_certificates(workspace_id uuid,student_id text,status text);
    create table academyos_ptm_slots(workspace_id uuid,student_id text,closed_at timestamptz,school_date date);
    create table academyos_sports_team_members(workspace_id uuid,student_id text,removed_at timestamptz);
    create table academyos_arts_ensemble_members(workspace_id uuid,student_id text,removed_at timestamptz);
    create table academyos_department_asset_loans(workspace_id uuid,borrower_kind text,borrower_id text,returned_at timestamptz);
    create table academyos_custom_department_records(id uuid,workspace_id uuid);
    create table academyos_custom_department_group_members(group_id uuid,student_id text);
    create function academyos_attach_change_feed(text) returns void language sql as 'select';
    create schema cron;
    create table cron.job(jobname text,schedule text,command text);
    create function cron.schedule(text,text,text) returns void language sql as
      'insert into cron.job values ($1,$2,$3)';
  `);
  for (const [file,...names] of [
    ['schema','workspaces'],
    ['invitations','invitations'],
    ['migrations/20261125164059_connected_timetable_attendance','timetable_periods','attendance_registers','attendance_entries'],
    ['migrations/20261125233746_connected_gradebook','marks_windows','marks_entries'],
    ['migrations/20261126001046_connected_family_portals','family_links'],
    ['migrations/20261126004114_connected_admissions','admissions','admission_events'],
    ['migrations/20261126014500_examination_report_cards','report_runs','report_cards'],
  ]) {
    const source=sql(file);
    for (const table of names) await db.exec(definition(source,table));
  }
  await db.exec('alter table academyos_timetable_periods add column cover_teacher_member_id text');
  for(const name of ['approval_campuses','approval_member'])
    await db.exec(definition(migration('20261126021900_shared_approvals'),name,'function'));
  await db.exec(definition(migration('20261203120000_shared_school_calendar'),'school_calendar_staff_scope','function'));
  for (const file of [
    '20261204070000_student_master_register',
    '20261204100000_student_identifiers',
    '20261206020300_workspace_configuration_hash',
    '20261212010000_student_transfers',
    '20261212010100_student_transfer_schedule',
    '20261212140805_student_documents',
    '20261215010000_student_rollover',
  ]) {
    await db.exec(migration(file).replace('create extension if not exists pg_cron;',''));
  }
}

async function check(db) {
  await install(db);
  const q = async (sql, args = []) => (await db.query(sql, args)).rows;
  const one = async (sql, args) => (await q(sql, args))[0];
  const school = uuid(1), owner = uuid(2);
  const keeper = uuid(20), duplicate = uuid(21);
  const admissions = {id:'admissions', user:uuid(3), role:'Admissions'};
  const office = {id:'office', user:uuid(4), role:'Front office'};
  const south = {id:'south', user:uuid(5), role:'Admissions'};
  const teacher = {id:'teacher', user:uuid(6), role:'Teacher'};
  const staff = [admissions, office, south, teacher];
  const baseline = {
    version:1, school:{slug:'north', timezone:'Asia/Kolkata'},
    academic:{name:'Current year', grades:['Grade 6','Grade 7']},
    members:staff.map(({id, role}) => ({id, role, name:id, email:id+'@example.test', status:'Active'})),
    campuses:[
      {id:'n', name:'North', staffIds:['admissions','office','teacher'], studentIds:[keeper,duplicate,'c','d']},
      {id:'s', name:'South', staffIds:['admissions','office','south'], studentIds:['e']},
    ],
    classes:[
      {id:'six', campusId:'n', grade:'Grade 6', section:'A', seatCapacity:6, studentIds:[keeper,'c'],
        rteReservedSeats:1, rteStudentIds:['c']},
      {id:'six-b', campusId:'n', grade:'Grade 6', section:'B', seatCapacity:6, studentIds:[duplicate]},
      {id:'seven', campusId:'n', grade:'Grade 7', section:'B', seatCapacity:3, studentIds:['d']},
      {id:'south-six', campusId:'s', grade:'Grade 6', section:'A', seatCapacity:3, studentIds:['e']},
    ],
    students:[keeper,duplicate,'c','d','e'].map((id,i) => ({
      id, name:['Ria Shah','Riya Shah','Sam Ray','Rohan Roy','Asha Das'][i],
      admissionNo:'ADM-'+(i+1), grade:id==='d'?'Grade 7':'Grade 6',
    })),
  };
  await q('insert into auth.users select unnest($1::uuid[])', [[owner, ...staff.map(s=>s.user)]]);
  await q("insert into academyos_workspaces(id,owner_id,slug,school_name,configuration) values ($1,$2,'north','QA School',$3)",
    [school, owner, baseline]);
  for (const [i,m] of baseline.members.entries()) {
    await q(`insert into academyos_invitations(workspace_id,member_id,email,name,role,user_id,status)
      values($1,$2,$3,$4,$5,$6,'accepted')`, [school, m.id, m.email, m.name, m.role, staff[i].user]);
  }
  await q(`insert into academyos_admissions(id,workspace_id,enrolled_class_id,stage,student_name,admission_number,
      guardian_name,guardian_email,grade,receipt_reference)
    values($1,$2,'six','admitted','Ria Shah','ADM-1','Parent Shah','parent@example.test','Grade 6','REC-10')`,[keeper,school]);
  await db.exec(migration('20261215042836_student_corrections'));

  let revision = 1;
  const rpc = async (action, payload = {}, actor = admissions, rev = revision) =>
    (await one('select academyos_student_corrections($1,$2,$3,$4,$5,$6) data',
      [school, rev, actor.user, actor.id, action, payload])).data;
  const deny = (promise, code) => assert.rejects(promise, error => {
    assert.equal(error.code, code, error.message);
    return true;
  });
  const review = (request, comment = 'Checked against the original documents') => ({requestId:request.requestId, comment});
  const correction = {studentId:keeper, name:'Riya Shah', admissionNo:'ADM-10', birthDate:'2015-06-10',
    reason:'Correct transcription against the birth certificate'};
  const merge = {studentId:keeper, duplicateId:duplicate, reason:'Two enrolments found for the same student'};
  const detail = (studentId = keeper, actor) => rpc('read', {studentId}, actor);
  const workspace = () => one('select revision,configuration from academyos_workspaces where id=$1',[school]);
  // Simulate changes made by other workflows. All corrections RPC calls run under the service role.
  const seed = async (sql, args) => {
    await db.exec('reset role');
    try { await q(sql, args); }
    finally { await db.exec('set role service_role'); }
  };

  await db.exec('set role authenticated');
  await deny(rpc('read'), '42501');
  await deny(rpc('correct', correction), '42501');
  await db.exec('set role service_role');
  await deny(q('select * from academyos_student_birth_dates'), '42501');
  await deny(q('select * from academyos_student_corrections'), '42501');
  await deny(q('select * from academyos_student_correction_events'), '42501');
  await deny(rpc('read', {}, teacher), '42501');
  await deny(rpc('read', {}, {...office, user:admissions.user}), '42501');
  await deny(rpc('read', {}, admissions, 2), '40001');
  await deny(detail(keeper, south), '42501');
  await deny(rpc('correct', correction, south), '42501');
  await deny(rpc('merge', {...merge, studentId:'e'}, south), '42501');
  assert.equal((await detail('e', south)).student.name, 'Asha Das');
  const initial = await detail();
  assert.equal(initial.revision, 1);
  assert.equal(initial.timezone, 'Asia/Kolkata');
  assert.equal(initial.student.birthDate, null);
  assert.deepEqual(initial.requests, []);

  for (const bad of [
    {name:'X'}, {admissionNo:''}, {reason:' '}, {birthDate:'2015-02-29'}, {birthDate:'2999-01-01'},
    {name:'Ria Shah', admissionNo:'ADM-1', birthDate:null},
  ]) await deny(rpc('correct', {...correction,...bad}), '22023');
  await deny(rpc('correct', {...correction,admissionNo:'adm-2'}), '40001');

  const pending = await rpc('correct', correction);
  assert.equal(pending.status, 'pending');
  const mine = await detail();
  assert.deepEqual(mine.student, initial.student);
  assert.equal(mine.requests[0].canReview, false);
  const queue = await rpc('read', {}, office);
  assert.equal(queue.requests.length, 1);
  assert.equal(queue.requests[0].id, pending.requestId);
  assert.equal(queue.requests[0].canReview, true);
  assert.deepEqual((await rpc('read', {}, south)).requests, []);
  await deny(rpc('approve', review(pending), south), '42501');
  await deny(rpc('approve', review(pending)), '42501');
  await deny(rpc('decline', review(pending)), '42501');
  await deny(rpc('decline', review(pending,''), office), '22023');
  await deny(rpc('correct', correction), '40001');
  await deny(rpc('merge', merge), '40001');
  const declined = await rpc('decline', review(pending, 'Please verify the admission number'), office);
  assert.equal(declined.status, 'declined');
  await deny(rpc('approve', review(pending), office), '40001');
  await db.exec('reset role');
  assert.deepEqual(await workspace(), {revision,configuration:baseline});
  await db.exec('set role service_role');

  // The workspace revision alone cannot detect an intervening identity edit.
  const stale = await rpc('correct', correction);
  await seed(`update academyos_workspaces set configuration=jsonb_set(configuration,'{students,0,name}','"Changed name"')`);
  await deny(rpc('approve', review(stale), office), '40001');
  assert.equal((await detail()).student.name, 'Changed name');
  await seed('update academyos_workspaces set configuration=$1', [baseline]);
  await rpc('decline', review(stale, 'Outdated student details'), office);
  const valid = await rpc('correct', correction);
  assert.equal((await rpc('approve', review(valid), office)).status, 'approved');
  await deny(detail(), '40001');
  revision++;
  await deny(rpc('approve', review(valid), office), '40001');
  const corrected = await detail();
  assert.equal(corrected.student.name, correction.name);
  assert.equal(corrected.student.admissionNo, correction.admissionNo);
  assert.equal(corrected.student.birthDate, correction.birthDate);
  const approved = corrected.requests.find(r => r.status==='approved');
  assert.equal(approved.before.name, 'Ria Shah');
  assert.equal(approved.before.admissionNo, 'ADM-1');
  assert.equal(approved.before.birthDate, null);
  assert.equal(approved.after.birthDate, correction.birthDate);
  assert.equal(approved.requestedBy, admissions.id);
  assert.equal(approved.reviewedBy, office.id);
  assert.equal(corrected.requests.find(r => r.id===declined.requestId).comment, 'Please verify the admission number');
  assert.equal(corrected.requests.filter(r => r.status==='declined').length, 2);
  await db.exec('reset role');
  const expected = structuredClone(baseline);
  Object.assign(expected.students[0], {name:correction.name, admissionNo:correction.admissionNo});
  assert.deepEqual(await workspace(), {revision,configuration:expected});
  assert.deepEqual(await one('select student_name,admission_number,revision from academyos_admissions where id=$1',[keeper]),
    {student_name:correction.name, admission_number:correction.admissionNo, revision:2});
  await db.exec('set role service_role');

  // Previously enrolled duplicates, active portals, transfers and siblings require manual resolution.
  await deny(rpc('merge', {...merge, duplicateId:keeper}), '22023');
  for (const duplicateId of ['c','d','e']) await deny(rpc('merge', {...merge,duplicateId}), '40001');
  await deny(rpc('merge', {...merge,studentId:duplicate,duplicateId:keeper}), '40001');
  await seed(`insert into academyos_family_links(id,workspace_id,student_id,role,email)
    values($1,$2,$3,'guardian','guardian@example.test')`, [uuid(30),school,duplicate]);
  await deny(rpc('merge', merge), '40001');
  await seed('update academyos_family_links set revoked_at=now()');
  await seed(`insert into academyos_student_transfers(workspace_id,student_id,source,destination,rte,effective_on,
    reason,requested_by,member_id,requested_name) values($1,$2,'{"id":"six-b"}','{"id":"six"}',false,current_date+7,
    'Section change',$3,'office','Office')`, [school,duplicate,office.user]);
  await deny(rpc('merge', merge), '40001');
  await seed('update academyos_student_transfers set cancelled_at=now()');
  await seed('insert into academyos_student_siblings values($1,$2,$3)', [school,keeper,duplicate]);
  await deny(rpc('merge', merge), '40001');
  await seed("update academyos_student_siblings set first_student=$1,second_student='d'", [duplicate]);

  const staleMerge = await rpc('merge', merge);
  assert.equal(staleMerge.status, 'pending');
  await deny(rpc('approve', review(staleMerge)), '42501');
  await deny(rpc('correct', {...correction,studentId:duplicate,admissionNo:'ADM-22'}), '40001');
  await seed("insert into academyos_student_sr_numbers values($1,$2,'SR-2')", [school,duplicate]);
  await deny(rpc('approve', review(staleMerge), office), '40001');
  assert.equal((await rpc('decline', review(staleMerge, 'New SR number found'), office)).status, 'declined');
  assert.equal((await detail(duplicate)).student.admissionNo, 'ADM-2');
  await db.exec('reset role');
  assert.deepEqual(await workspace(), {revision,configuration:expected});
  await q(`insert into academyos_student_identifiers(workspace_id,student_id,kind,identifier)
    values($1,$2,'pen','10021')`, [school,duplicate]);
  await q(`insert into academyos_student_documents(id,workspace_id,student_id,kind,version,filename,mime,size_bytes,uploaded_by)
    values($1,$2,$3,'photo',1,'photo.jpg','image/jpeg',1024,'Office')`, [uuid(31),school,duplicate]);
  // Finalized attendance and issued reports must keep their historical IDs.
  await q(`insert into academyos_timetable_periods(id,workspace_id,class_id,teacher_member_id,subject,school_date,starts_at,ends_at)
    values($1,$2,'six-b','teacher','Maths',current_date-1,'08:30','09:30')`, [uuid(32),school]);
  await q("insert into academyos_attendance_registers(period_id,status,finalized_at) values($1,'finalized',now())",[uuid(32)]);
  await q("insert into academyos_attendance_entries values($1,$2,'Present')",[uuid(32),duplicate]);
  await q(`insert into academyos_report_runs(id,workspace_id,class_id,campus_id,school_name,class_name,campus_name,title,
    academic_year,year_start,year_end,window_ids,student_count,status,published_on,publisher_name)
    values($1,$2,'six-b','n','QA School','Grade 6 B','North','Annual','Previous',current_date-365,current_date-1,
      array[$3::uuid],1,'published',current_date-1,'Exam office')`, [uuid(33),school,uuid(34)]);
  const marks = [{subject:'Maths',score:89}];
  await q("insert into academyos_report_cards values($1,$2,'Riya Shah','ADM-2',$3)",[uuid(33),duplicate,JSON.stringify(marks)]);
  await db.exec('set role service_role');
  await seed('update academyos_student_placements set starts_on=current_date-60 where student_id=$1',[duplicate]);
  const ready = await rpc('merge', merge, office);
  await seed("update academyos_invitations set status='revoked' where member_id='office'");
  await deny(rpc('approve', review(ready)), '40001');
  await seed("update academyos_invitations set status='accepted' where member_id='office'");
  // A newly added care alert must prevent approval, even after a successful submission.
  await seed('insert into academyos_care_alerts(workspace_id,student_id) values($1,$2)', [school,duplicate]);
  await deny(rpc('approve', review(ready)), '40001');
  assert.equal((await detail(duplicate)).student.admissionNo, 'ADM-2');
  await seed('update academyos_care_alerts set withdrawn_at=now()');
  await seed('insert into academyos_sports_team_members(workspace_id,student_id) values($1,$2)', [school,duplicate]);
  await deny(rpc('approve', review(ready)), '40001');
  await seed('update academyos_sports_team_members set removed_at=now()');
  assert.equal((await rpc('approve', review(ready))).status, 'approved');
  revision++;
  await deny(rpc('approve', review(ready)), '40001');
  await deny(detail(duplicate), '42501');
  const after = await detail();
  assert.equal(after.student.birthDate, correction.birthDate);
  const merged = after.requests.find(r => r.status==='approved' && r.duplicate);
  assert.equal(merged.before.admissionNo, correction.admissionNo);
  assert.equal(merged.duplicate.admissionNo, 'ADM-2');
  assert.equal(merged.duplicate.name, 'Riya Shah');
  assert.deepEqual(merged.linked,{documents:1,identifiers:1,siblings:1});
  const transfers = async actor => (await one('select academyos_read_student_transfers($1,$2,$3,$4,$5) data',
    [school,revision,actor.user,actor.id,keeper])).data;
  const enrolment = await transfers(office);
  assert.equal(enrolment.current.id,'six');
  assert.ok(enrolment.placements.some(p=>p.id==='six-b' && p.mergedFrom==='ADM-2' && p.endsOn));
  await deny(transfers(south),'42501');
  assert.deepEqual((await rpc('read', {}, south)).requests, []);
  await db.exec('reset role');
  expected.students.splice(1,1);
  expected.campuses[0].studentIds.splice(1,1);
  expected.classes[1].studentIds = [];
  assert.deepEqual(await workspace(), {revision,configuration:expected});
  assert.deepEqual(await one('select student_id,sr_number from academyos_student_sr_numbers'), {student_id:keeper,sr_number:'SR-2'});
  assert.deepEqual(await one('select student_id,identifier from academyos_student_identifiers'), {student_id:keeper,identifier:'10021'});
  assert.equal((await one('select student_id from academyos_student_documents where id=$1',[uuid(31)])).student_id, keeper);
  assert.deepEqual(await q('select first_student,second_student from academyos_student_siblings'),
    [{first_student:keeper,second_student:'d'}]);
  assert.deepEqual(await one("select student_id,placement->>'id' as class_id from academyos_student_placements where ends_before is not null"),
    {student_id:duplicate,class_id:'six-b'});
  assert.deepEqual(await q('select student_id,status from academyos_attendance_entries'), [{student_id:duplicate,status:'Present'}]);
  assert.deepEqual(await q('select student_id,admission_number,marks from academyos_report_cards'),
    [{student_id:duplicate,admission_number:'ADM-2',marks}]);

  // A later import cannot revive a merged ID. A campus change closes open requests
  // and the receiving campus must not inherit the former campus's private history.
  await deny(q('update academyos_workspaces set configuration=$1',[baseline]), '40001');
  assert.deepEqual(await workspace(), {revision,configuration:expected});
  await db.exec('set role service_role');
  const leaving = await rpc('correct', {...correction,birthDate:null,reason:'Missing proof of date of birth'});
  const moved = structuredClone(expected);
  moved.campuses[0].studentIds = ['c','d'];
  moved.campuses[1].studentIds.push(keeper);
  moved.classes[0].studentIds = ['c'];
  moved.classes[3].studentIds.push(keeper);
  await seed('update academyos_workspaces set configuration=$1,revision=revision+1',[moved]);
  revision++;
  await deny(rpc('approve', review(leaving), office), '40001');
  assert.deepEqual((await detail(keeper, south)).requests, []);
  assert.ok((await transfers(south)).placements.every(p=>!p.mergedFrom && p.campusId==='s'));
  const closed = (await detail()).requests.find(r => r.id===leaving.requestId);
  assert.equal(closed.status, 'declined');
  assert.equal(closed.canReview, false);
  await db.exec('reset role');
  const events = await q(`select action,actor_id,request_id,exposed_requests
    from academyos_student_correction_events where workspace_id=$1`, [school]);
  assert.ok(events.some(e => e.action==='read' && e.actor_id===office.user && e.exposed_requests.includes(pending.requestId)));
  assert.ok(events.every(e => e.actor_id!==south.user || (e.action==='read' && !e.exposed_requests?.length)));
  assert.ok(events.some(e => e.action==='close' && e.request_id===leaving.requestId));
  assert.equal(events.filter(e => e.action==='approve').length, 2);
  assert.equal(events.filter(e => e.action==='decline').length, 3);
  console.log('PASS: campus scope, reviewer separation, validation, stale requests, private dates, admission sync and decision history.');
  console.log('PASS: duplicate safeguards, merge approvals, linked register records, roster cleanup, placement history and audit events.');
  console.log('PASS: archived attendance and reports, retired ID protection, automatic closure on campus change and scoped history.');
}

const db = new PGlite();
check(db).catch(error => {
  console.error(error.message, error.where || '', error.detail || '', error.stack);
  process.exitCode = 1;
}).finally(() => db.close());
