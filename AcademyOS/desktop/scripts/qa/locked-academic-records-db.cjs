// PGlite only. Supply PGLITE_MODULE if @electric-sql/pglite isn't installed here.
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join,dirname} = require('node:path');
const mod = process.env.PGLITE_MODULE || '@electric-sql/pglite';
const {PGlite} = require(mod);
const {btree_gist} = require(join(dirname(require.resolve(mod)),'contrib','btree_gist.cjs'));
const db = new PGlite({extensions:{btree_gist}});
const sql = file=>readFileSync(join(__dirname,'../../supabase/migrations',file+'.sql'),'utf8').replaceAll('\r\n','\n');
const uid = id=>"'00000000-0000-4000-8000-"+String(id).padStart(12,'0')+"'";
const [school,other,owner,teacher,p1,p2,p3,h,w,report,topic,lesson,exam,event] = Array.from({length:14},(_,i)=>uid(i+1));
const blocked = (query,message=/academic period is locked/)=>assert.rejects(db.exec(query),err=>{
  assert.equal(err.code,'40001',query+' — '+err.message);
  assert.match(err.message,message);
  return true;
});
const change = (revision,action,kind='assessment')=>db.exec(
  "select public.academyos_change_period_lock("+school+","+owner+","+revision+",'"+kind+"','first','"+action+"',"+
  (action==='lock'?'null':"'Correct the register'")+")"
);
const term = {id:'first',name:'Autumn',start:'2023-09-01',end:'2023-12-31'};
const assessment = {id:'first',termId:'first',name:'Test',start:'2023-10-05',end:'2023-10-06'};
const config = {academic:{name:'2023–24',start:'2023-09-01',end:'2024-08-31',terms:[term],assessmentPeriods:[assessment],
  week:['Mon','Tue','Wed','Thu','Fri'],holidays:[]},campuses:[{id:'campus'}],classes:[],students:[]};

async function install() {
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create table auth.users(id uuid primary key);
    insert into auth.users values (${teacher});
    create table public.academyos_workspaces (id uuid primary key,owner_id uuid,configuration jsonb,
      revision integer default 1,updated_at timestamptz);
    grant select,update on public.academyos_workspaces to service_role;
    create function public.academyos_transfer_today(jsonb) returns date language sql as $$select date '2024-01-01'$$;
  `);
  // Use the real columns, foreign keys, substitution checks and register RPCs.
  for(const file of ['20261125164059_connected_timetable_attendance','20261125173104_period_substitutions'])
    await db.exec(sql(file));
  for(const file of ['20261125232022_connected_homework','20261125233746_connected_gradebook',
    '20261126014500_examination_report_cards','20261126123000_connected_lesson_planning',
    '20261203120000_shared_school_calendar','20261203130000_exam_datesheets'])
    await db.exec(sql(file).split('create function public.')[0]+'\ncommit;');
  await db.exec(sql('20261215070000_academic_periods'));
  await db.exec(sql('20261215080000_academic_period_locks'));
  await db.exec(sql('20261215090000_locked_academic_records'));
  for (const role of ['anon','authenticated','service_role']) {
    const check = await db.query(`select has_function_privilege($1::name,
      'public.academyos_require_open_school_days(uuid,date,date)','execute') allowed`,[role]);
    assert.equal(check.rows[0].allowed,false);
  }
}

async function seed() {
  await db.exec(`
    insert into academyos_workspaces(id,owner_id,configuration) values
      (${school},${owner},'${JSON.stringify(config)}'),(${other},${owner},'${JSON.stringify(config)}');
    insert into academyos_timetable_periods(id,workspace_id,class_id,teacher_member_id,subject,school_date,starts_at,ends_at)
    values (${p1},${school},'6a','t','Art','2023-10-05','10:00','10:30'),
      (${p2},${school},'6a','t','Art','2023-10-09','10:00','10:30'),
      (${p3},${other},'6a','t','Art','2023-10-05','10:00','10:30');
    insert into academyos_attendance_registers(period_id,status,saved_by) values
      (${p1},'draft',${teacher}),(${p2},'draft',${teacher});
    insert into academyos_attendance_entries select ${p1},i::text,'Present' from generate_series(1,300) i;
    insert into academyos_attendance_entries values (${p2},'a','Absent');
    insert into academyos_homework(id,workspace_id,teacher_member_id,class_id,subject,title,instructions,due_date,max_points)
      values (${h},${school},'t','6a','Art','Draw','Draw a fox','2023-10-05',15);
    insert into academyos_homework_reviews(homework_id,student_id,status) values (${h},'a','received');
    insert into academyos_marks_windows(id,workspace_id,class_id,teacher_member_id,subject,title,opens_on,closes_on,max_score)
      values (${w},${school},'6a','t','Art','Autumn','2023-10-04','2023-10-07',100);
    insert into academyos_marks_entries(window_id,student_id,kind,score) values (${w},'a','Score',82);
    insert into academyos_report_runs(id,workspace_id,class_id,campus_id,school_name,class_name,campus_name,title,
      academic_year,year_start,year_end,window_ids,student_count,created_by)
      values (${report},${school},'6a','c1','Test','6a','Main','Term 1','2023–24','2023-09-01','2024-08-31',
        array[${w}::uuid],1,${teacher});
    insert into academyos_report_cards values (${report},'a','Alex','A001','[{"score":82}]');
    insert into academyos_syllabus_topics(id,workspace_id,teacher_member_id,class_id,subject,year_start,title)
      values (${topic},${school},'t','6a','Art','2023-09-01','Drawing');
    insert into academyos_lesson_plans(id,topic_id,title,school_date,objective,status)
      values (${lesson},${topic},'Drawing animals','2023-10-06','Draw two shapes','ready');
    insert into academyos_exam_sessions(id,workspace_id,campus_id,class_id,title,subject,school_date,starts_at,ends_at,created_by,updated_by)
      values (${exam},${school},'c1','6a','Midterm','Art','2023-10-06','10:00','11:00',${teacher},${teacher});
    insert into academyos_school_calendar_events(id,workspace_id,kind,title,school_date,created_by,updated_by)
      values (${event},${school},'event','Art club','2023-10-05',${teacher},${teacher});
  `);
}

async function run() {
  await install();
  await seed();
  await db.exec('set role service_role');
  await change(1,'lock');
  const move = (id,date)=>`update academyos_timetable_periods set school_date='${date}' where id=${id}`;
  const correct = `update academyos_attendance_entries set status='Late' where period_id=${p1}`;
  const saveRegister = `select academyos_save_attendance_register(${school},2,${p1},1,'t',${teacher},1,
    'draft','[{"studentId":"1","status":"Late"}]')`;
  for (const query of [
    move(p1,'2023-10-09'),move(p2,'2023-10-06'),saveRegister,correct,
    `delete from academyos_attendance_entries where period_id=${p1}`,
    `update academyos_attendance_entries set period_id=${p2} where period_id=${p1}`,
    `insert into academyos_attendance_entries values(${p2},'extra','Present'),(${p1},'extra','Absent')`,
    `update academyos_homework set due_date='2023-10-11'`,
    `update academyos_homework_reviews set status='graded',score=10`,
    `delete from academyos_marks_entries`,
    `update academyos_marks_windows set closed_at=now()`,
    `update academyos_report_runs set status='discarded',closed_at=now()`,
    `insert into academyos_report_cards values (${report},'b','Pat','A002','[{"score":90}]')`,
    `update academyos_lesson_plans set school_date='2023-10-10'`,
  ]) await blocked(query);
  assert.equal((await db.query("select count(*)::int total from academyos_attendance_entries where status='Present'")).rows[0].total,300);
  await db.exec(move(p3,'2023-10-06'));
  await db.exec(move(p2,'2023-10-07'));
  await db.exec('reset role');
  for(const query of [
    'delete from academyos_syllabus_topics','delete from academyos_timetable_periods',
    'update academyos_exam_sessions set revision=revision+1',
    "update academyos_school_calendar_events set cancelled_at=now()",
    `insert into academyos_school_calendar_events(id,workspace_id,kind,title,school_date,created_by,updated_by)
      values (gen_random_uuid(),${school},'event','Art club','2023-10-06',${teacher},${teacher})`
  ]) await blocked(query);
  console.log('PASS locked grades, reports, plans, homework, exams, calendar, timetable and batch attendance');
  await change(2,'lock','term');
  await blocked(move(p2,'2023-11-01'));
  await change(3,'reopen','term');
  await blocked(correct);
  await change(4,'reopen');
  await db.exec(correct);
  assert.equal((await db.query("select count(*)::int total from academyos_attendance_entries where status='Late'")).rows[0].total,300);
  await db.exec('update academyos_marks_entries set score=83');
  await db.exec("update academyos_exam_sessions set room='Room 2'");
  await db.exec(`insert into academyos_academic_period_events
      (workspace_id,workspace_revision,actor_id,actor_name,period_kind,period_id,action,before_entry)
      values (${school},6,${owner},'Admin','term','prior','archive',
        '{"lockedAt":"2023-06-02T03:00:00Z","start":"2023-01-01","end":"2023-05-31"}')`);
  await blocked(move(p2,'2023-05-31'),/Archived periods cannot be reopened/);
  await change(5,'lock','term');
  await db.exec(`delete from auth.users where id=${teacher}`);
  await db.exec(`delete from academyos_workspaces where id=${school}`);
  assert.equal((await db.query('select count(*)::int total from academyos_timetable_periods')).rows[0].total,1);
  console.log('PASS independent term/assessment locks, reopening, archived dates, tenant isolation and cascades');
}

run().catch(error=>{
  console.error(error.message,error.code,error.where||'',error.stack?.slice(-450));
  process.exitCode=1;
}).finally(()=>db.close());
