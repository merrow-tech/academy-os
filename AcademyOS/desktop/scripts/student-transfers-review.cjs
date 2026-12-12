const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {PGlite}=require(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const migration=name=>readFileSync(join(__dirname,'../supabase/migrations',name+'.sql'),'utf8');
function definition(file,name) {
  const sql=migration(file);
  const start=sql.indexOf('create function public.'+name+'(');
  assert.ok(start>=0,name);
  return sql.slice(start,sql.indexOf('$$;',start)+3);
}

async function check(db) {
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users(id uuid primary key);
    create table academyos_workspaces(id uuid primary key,owner_id uuid,revision integer,configuration jsonb,updated_at timestamptz);
    create table academyos_invitations(workspace_id uuid,member_id text,user_id uuid,email text,status text);
    create table academyos_timezone_names(name text primary key);
    insert into academyos_timezone_names values('Asia/Kolkata');
    create table academyos_timetable_periods(id uuid,workspace_id uuid,revision int,class_id text,school_date date,
      teacher_member_id text,cover_teacher_member_id text);
    create table academyos_attendance_entries(period_id uuid,student_id text,status text);
    create table academyos_student_leave_requests(workspace_id uuid,student_id text,status text,starts_on date,ends_on date);
    create table academyos_admissions(id uuid,workspace_id uuid,enrolled_class_id text,stage text);
    create table academyos_admission_events(admission_id uuid,stage text,recorded_at timestamptz);
    create function academyos_attach_change_feed(text) returns void language sql as 'select';
  `);
  await db.exec(definition('20261126021900_shared_approvals','academyos_approval_campuses'));
  await db.exec(definition('20261203120000_shared_school_calendar','academyos_school_calendar_staff_scope'));
  await db.exec(migration('20261204070000_student_master_register'));
  await db.exec(migration('20261204100000_student_identifiers'));
  const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
  const school=uuid(1);
  const roles=['Admissions','Front office','Teacher'];
  const students=['ann','bo','cy'];
  const config={
    school:{timezone:'Asia/Kolkata'},academic:{name:'Test year'},
    members:roles.map((role,i)=>({id:'m'+i,name:'Staff '+i,email:i+'@example.test',status:'Active',role})),
    campuses:[{id:'n',name:'North',staffIds:['m0','m1','m2'],studentIds:students},
      {id:'s',name:'South',staffIds:['m0','m2']}],
    classes:[{id:'a',grade:'6',section:'A',campusId:'n',studentIds:students,rteReservedSeats:1,rteStudentIds:['cy'],seatCapacity:3},
      {id:'b',grade:'6',section:'B',campusId:'n',studentIds:[],seatCapacity:1},
      {id:'c',grade:'6',section:'C',campusId:'s',seatCapacity:2,rteReservedSeats:1},
      {id:'d',grade:'7',section:'D',campusId:'n',seatCapacity:5}],
    students:students.map(id=>({id,name:id,grade:'6',admissionNo:id})),
  };
  const query=async(sql,args=[])=>(await db.query(sql,args)).rows;
  const one=async(sql,args)=>(await query(sql,args))[0];
  const rpc=async(name,args)=>(await one('select academyos_'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') result',args)).result;
  const deny=(promise,code)=>assert.rejects(promise,e=>e.code===code);
  await query('insert into academyos_workspaces values ($1,$2,1,$3,now())',[school,uuid(2),config]);
  await db.exec(migration('20261212010000_student_transfers'));
  // PGlite has no pg_cron worker. Capture the scheduled command and run it explicitly below.
  await db.exec(`
    create schema cron;
    create table cron.job(jobname text,schedule text,command text);
    create function cron.schedule(text,text,text) returns void language sql as
      'insert into cron.job values ($1,$2,$3)';
    set role service_role;
  `);
  await deny(query("select academyos_write_student_transfer(null,null,null,null,null,null,null,null,null,null)"),'42501');
  await db.exec('reset role');
  await db.exec(migration('20261212010100_student_transfer_schedule').replace('create extension if not exists pg_cron;',''));
  const job=await one("select * from cron.job where jobname='academyos-student-transfers'");
  assert.equal(job.schedule,'* * * * *');
  assert.equal(job.command,'select public.academyos_run_student_transfers()');
  for(const [i,m] of config.members.entries()){
    await query('insert into auth.users values ($1)',[uuid(10+i)]);
    await query("insert into academyos_invitations values ($1,$2,$3,$4,'accepted')",[school,m.id,uuid(10+i),m.email]);
  }
  const {today,tomorrow,yesterday}=await one(`select d::text today,(d+1)::text tomorrow,(d-1)::text yesterday
    from (select (now() at time zone 'Asia/Kolkata')::date d) dates`);
  const actor=(i=0,student='ann',revision=1)=>[school,revision,uuid(10+i),'m'+i,student];
  await db.exec(`
    create schema storage;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(bucket_id text,name text,metadata jsonb);
  `);
  await db.exec(migration('20261212140805_student_documents'));
  const checkTransferAccess=await require('./student-documents-review.cjs')({db,actor,school,query,rpc,deny,uuid,today,tomorrow});
  const read=(...args)=>rpc('read_student_transfers',actor(...args));
  const move=({staff,student,rev,src='a',dst='c',date=tomorrow,reason='Family requested',cancel=null}={})=>
    rpc('write_student_transfer',[...actor(staff,student,rev),src,dst,date,reason,cancel]);
  const state=()=>one('select configuration,revision from academyos_workspaces');
  await query("insert into academyos_timetable_periods values($1,$2,1,'a',$3,'teacher',null)",[uuid(9),school,yesterday]);
  await query("insert into academyos_attendance_entries values($1,'bo','Present')",[uuid(9)]);
  await query("insert into academyos_student_leave_requests values ($1,'ann','approved',$2,$2)",[school,yesterday]);
  await query("insert into academyos_timetable_periods values($1,$2,1,'a',$3,'teacher',null)",[uuid(8),school,today]);
  await query("insert into academyos_attendance_entries values($1,'ann','Present')",[uuid(8)]);
  await db.exec('set role authenticated');
  await deny(read(),'42501');
  await deny(move(),'42501');
  await db.exec('set role service_role');
  assert.equal(await rpc('student_transfers_ready',[]),true);
  await deny(query('select * from academyos_student_transfers'),'42501');
  await deny(rpc('run_student_transfers',[]),'42501');
  assert.equal((await read()).today,today);
  assert.deepEqual((await read(1)).destinations.map(c=>c.id),['b']);
  await deny(read(2),'42501');
  await deny(move({staff:1}),'42501');
  await deny(move({staff:2}),'42501');
  await deny(move({student:'unknown'}),'42501');
  await deny(move({date:yesterday}),'22023');
  await deny(move({date:today}),'40001');
  await deny(move({dst:'d'}),'22023');
  await deny(move({dst:'a'}),'22023');
  await deny(move({reason:' '}),'22023');
  await deny(move({student:'cy',dst:'b'}),'40001');
  await move();
  await deny(move(),'40001');
  await deny(move({student:'bo'}),'40001');
  const [scheduled]=(await read()).history;
  assert.equal(scheduled.effectiveOn,tomorrow);
  assert.equal((await read(1)).history.length,0);
  await deny(move({staff:1,cancel:scheduled.id}),'40001');
  assert.deepEqual(await rpc('transfer_holds',[school]),{c:{general:1,rte:0}});
  await db.exec('reset role; select academyos_run_student_transfers()');
  assert.deepEqual((await state()).configuration,config);
  await deny(query(`update academyos_workspaces set configuration=jsonb_set(configuration,'{classes,2,studentIds}','["new"]')`),'40001');
  await deny(query(`update academyos_workspaces set configuration=jsonb_set(configuration,'{classes,2,seatCapacity}','1')`),'40001');
  await move({cancel:scheduled.id});
  await deny(move({cancel:scheduled.id}),'40001');
  assert.deepEqual(await rpc('transfer_holds',[school]),{});
  await move({staff:1,student:'bo',date:today,dst:'b'});
  await deny(move(),'40001');
  assert.deepEqual((await state()).configuration.classes[1].studentIds,['bo']);
  assert.deepEqual(await rpc('period_roster',[school,2,uuid(9),1,'teacher']),['ann','bo','cy']);
  await deny(rpc('period_roster',[school,2,uuid(9),1,'stranger']),'40001');
  assert.equal((await one('select status from academyos_attendance_entries')).status,'Present');
  await move({rev:2,student:'cy',dst:'c'});
  await move({rev:2});
  assert.deepEqual(await rpc('transfer_holds',[school]),{c:{general:1,rte:1}});
  // Advance the database-local school day in this isolated test.
  await db.exec(`create or replace function academyos_transfer_today(config jsonb) returns date language sql stable as
    $$ select (now() at time zone 'Asia/Kolkata')::date + 1 $$;`);
  await query("insert into academyos_timetable_periods values($1,$2,1,'c',$3,'teacher',null)",[uuid(7),school,tomorrow]);
  await deny(rpc('period_roster',[school,2,uuid(7),1,'teacher']),'40001');
  await db.exec(job.command);
  await db.exec(job.command);
  const {configuration,revision}=await state();
  assert.equal(revision,4);
  await checkTransferAccess(revision);
  assert.deepEqual((await rpc('period_roster',[school,4,uuid(7),1,'teacher'])).sort(),['ann','cy']);
  assert.deepEqual(await rpc('attendance_approved_leave',[school,4,uuid(9),1,'teacher']),['ann']);
  assert.deepEqual(configuration.classes[0].studentIds,[]);
  assert.deepEqual(configuration.classes[0].rteStudentIds,[]);
  assert.deepEqual(configuration.classes[2].rteStudentIds,['cy']);
  assert.deepEqual(configuration.classes[2].studentIds.sort(),['ann','cy']);
  assert.deepEqual(configuration.campuses[0].studentIds,['bo']);
  assert.deepEqual(configuration.campuses[1].studentIds.sort(),['ann','cy']);
  assert.deepEqual(configuration.students,config.students);
  await deny(read(1,'ann',4),'42501');
  const result=await read(0,'ann',4);
  assert.equal(result.current.campus,'South');
  assert.deepEqual(result.placements.map(p=>[p.campus,p.startsOn,p.endsOn]),[['South',tomorrow,null],['North',null,today]]);
  assert.ok(result.history[0].appliedAt && result.history[1].cancelledAt);
  assert.equal(result.history[0].source.campus,'North');
  assert.equal(result.history[0].reason,'Family requested');
  const logs=await query("select action,count(*)::int n from academyos_student_register_events where transfer_id is not null group by action");
  assert.deepEqual(Object.fromEntries(logs.map(r=>[r.action,r.n])),{schedule_transfer:4,apply_transfer:3,cancel_transfer:1});
  console.log('Student transfers passed: campus scope, reservations, RTE, conflicts, cancellation, dated rosters, scheduler and audit.');
}
const db=new PGlite();
check(db).catch(e=>{console.error(e.message,e.where,e.detail,e.stack);process.exitCode=1}).finally(()=>db.close());
