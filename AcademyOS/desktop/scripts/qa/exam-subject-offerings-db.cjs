// Isolated PostgreSQL only. Set PGLITE_MODULE to the local @electric-sql/pglite package.
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {dirname,join}=require('node:path');
const mod=process.env.PGLITE_MODULE||'@electric-sql/pglite';
const {PGlite}=require(mod);
const {btree_gist}=require(join(dirname(require.resolve(mod)),'contrib','btree_gist.cjs'));
const db=new PGlite({extensions:{btree_gist}});
const migration=name=>readFileSync(join(__dirname,'../../supabase/migrations',name+'.sql'),'utf8');
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [school,user,old,exam,legacy]=[1,2,3,4,5].map(uuid);
const config={
  academic:{subjects:['Art','English']},
  campuses:[{id:'main',staffIds:['m1']}],
  classes:[{id:'6a',grade:'Grade 6',campusId:'main'},{id:'7b',grade:'Grade 7',campusId:'main'}],
  members:[{id:'m1',role:'Examinations',status:'Active',email:'staff@example.test'}],
};
const draft={campusId:'main',classId:'6a',subject:'Art',date:'2027-01-14',title:'Midterm',
  startsAt:'09:00',endsAt:'10:00',room:'Hall'};
const change=(id,action,revision,values=null,schoolRevision=2)=>db.query(
  "select academyos_change_exam_session($1,$2,$3,'m1',$4,$5,$6,$7)",
  [school,schoolRevision,user,id,revision,action,values],
);
const disallowed=promise=>assert.rejects(promise,error=>error.code==='22023'&&/subject offered/.test(error.message));

async function run() {
  await db.exec(`
    create role service_role bypassrls; create role authenticated; create role anon;
    create table academyos_workspaces(id uuid primary key,owner_id uuid,configuration jsonb,revision integer);
    create table academyos_invitations(workspace_id uuid,user_id uuid,member_id text,email text,status text);
    insert into academyos_invitations values ('${school}','${user}','m1','staff@example.test','accepted');
  `);
  // Include the datesheet's real campus and staff checks without loading unrelated calendars.
  const approval=migration('20261126021900_shared_approvals');
  await db.exec(approval.slice(approval.indexOf('create function public.academyos_approval_campuses'),
    approval.indexOf('create function public.academyos_routed_reviewer')));
  await db.exec(migration('20261203120000_shared_school_calendar').split('create function public.academyos_school_calendar_snapshot')[0]+'commit;');
  await db.exec(migration('20261203130000_exam_datesheets'));
  await db.query('insert into academyos_workspaces values ($1,null,$2,1)',[school,config]);
  await change(old,'save',0,draft,1);
  await db.exec(migration('20261215111000_exam_subject_offerings'));
  config.academic.subjectProfiles=[{name:'Art',code:'ART',offerings:[
    {grade:'Grade 7',rule:'elective',language:'none',theory:20,practical:80},
  ]}];
  await db.query('update academyos_workspaces set revision=2,configuration=$1 where id=$2',[config,school]);
  await db.exec('set role service_role');
  await disallowed(change(exam,'save',0,draft));
  await disallowed(change(old,'publish',1,{...draft,classId:'7b'}));
  await change(old,'cancel',1);
  await change(exam,'save',0,{...draft,classId:'7b'});
  await disallowed(change(exam,'save',1,draft));
  await change(exam,'publish',1);
  await change(legacy,'save',0,{...draft,subject:'English'});
  await change(legacy,'publish',1);
  await db.exec('reset role');
  const result=await db.query('select status,revision from academyos_exam_sessions order by id');
  assert.deepEqual(result.rows,[{status:'cancelled',revision:2},{status:'published',revision:2},{status:'published',revision:2}]);
  console.log('PASS exam draft validation, stored class on publish, cancellation and legacy subjects');
}
run().catch(error=>{console.error(error.message,error.code,error.where);process.exitCode=1;}).finally(()=>db.close());
