// Exercise the transport incident timeline against PostgreSQL in memory.
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {PGlite} = require(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const migration = name => readFileSync(join(__dirname,'../supabase/migrations',name+'.sql'),'utf8');

async function review(db) {
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz);
    create function auth.uid() returns uuid language sql as $$select null::uuid$$;
    create table academyos_workspaces(id uuid primary key,configuration jsonb,revision integer,owner_id uuid);
    create table academyos_invitations(id uuid primary key default gen_random_uuid(),user_id uuid,workspace_id uuid,
      member_id text,email text,name text,accepted_at timestamptz,status text);
    create table academyos_transport_routes(id uuid primary key,workspace_id uuid,name text,code text);
    create table academyos_transport_trips(id uuid primary key,workspace_id uuid,route_id uuid,campus_id text,
      direction text,service_on date,started_at timestamptz,completed_at timestamptz);
    grant select on all tables in schema public to service_role;
    grant update on academyos_workspaces to service_role;
  `);
  const approvals=migration('20261126021900_shared_approvals');
  await db.exec(approvals.slice(approvals.indexOf('create function public.academyos_approval_member'),
    approvals.indexOf('create function public.academyos_routed_reviewer')));
  await db.exec(migration('20261129150000_transport_incidents'));
  const workspace=randomUUID(),route=randomUUID(),trip=randomUUID(),prior=randomUUID(),id=randomUUID();
  const users={transport:randomUUID(),director:randomUUID(),principal:randomUUID()};
  const school={school:{timezone:'Asia/Kolkata'},campuses:[{id:'main',name:'Main',staffIds:['transport','director']}],
    members:Object.keys(users).map(id=>({id,status:'Active',email:id+'@school.test',role:id[0].toUpperCase()+id.slice(1)}))};
  await db.query('insert into academyos_workspaces values ($1,$2,1,null)',[workspace,school]);
  for(const [member,user] of Object.entries(users)){
    await db.query('insert into auth.users values ($1,$2,now())',[user,member+'@school.test']);
    await db.query(`insert into academyos_invitations(user_id,workspace_id,member_id,email,name,accepted_at,status)
      values($1,$2,$3,$4,$5,now(),'accepted')`,[user,workspace,member,member+'@school.test',member+' staff']);
  }
  await db.query("insert into academyos_transport_routes values ($1,$2,'North loop','R01')",[route,workspace]);
  await db.query(`insert into academyos_transport_trips values ($1,$2,$3,'main','pickup','2024-02-01',
    '2024-02-01T01:30:00Z','2024-02-01T03:30:00Z')`,[trip,workspace,route]);
  const report=(key,occurredAt)=>db.query(`select academyos_write_transport_incident($1,1,$2,'transport','transport','report',$3,$4,$5)`,
    [workspace,users.transport,key,trip,{title:'Delay',kind:'delay',severity:'standard',details:'Traffic',location:'Lake',occurredAt}]);
  const acknowledge=role=>db.query(`select academyos_write_transport_incident($1,1,$2,$3,$3,'acknowledge',$4,null,'{}')`,
    [workspace,users[role],role,id]);
  const read=async(role,view='inbox',filter='all')=>(await db.query(
    'select academyos_read_transport_incidents($1,1,$2,$3,$3,$4,$5,$6,0) as result',
    [workspace,users[role],role,view,view==='trip'?trip:null,filter])).rows[0].result;

  await report(prior);
  await db.exec(migration('20261214010000_transport_incident_timeline'));
  await db.exec('set role service_role');
  assert.equal((await read('director')).records[0].occurredAt,null);
  await report(id,'2024-02-01T07:35');
  await report(id,'2024-02-01T07:35');
  await assert.rejects(report(id,'2024-02-01T07:36'),{code:'23505'});
  for (const time of ['2024-02-01T09:01','2024-01-31T07:31','2024-02-01T28:13','bad']) {
    await assert.rejects(report(randomUUID(),time),{code:'22023'});
  }
  const page=await read('transport','trip');
  assert.equal(page.supportsIncidentTime,true);
  assert.equal(page.records.length,2);
  const event=page.records.find(row=>row.id===id);
  assert.equal(new Date(event.occurredAt).toISOString(),'2024-02-01T02:05:00.000Z');
  assert.equal(event.reportedBy,'transport staff');
  assert.ok(Date.parse(event.tripStartedAt)<Date.parse(event.occurredAt));
  assert.ok(Date.parse(event.tripCompletedAt)>Date.parse(event.occurredAt));
  assert.equal((await read('director','banner')).outstanding,2);
  assert.equal((await read('principal')).records.length,0);
  await assert.rejects(acknowledge('principal'),{code:'42501'});
  await acknowledge('director');
  const reviewed=(await read('director')).records.find(row=>row.id===id);
  assert.equal(reviewed.acknowledgedBy,'director staff');
  assert.ok(reviewed.acknowledgedAt);
  assert.equal((await read('director','inbox','outstanding')).records.length,1);
  assert.ok(!JSON.stringify(reviewed).includes('@school.test'));
  for(const uid of Object.values(users))assert.ok(!JSON.stringify(reviewed).includes(uid));
  await db.exec('reset role;set role authenticated');
  await assert.rejects(read('director'),{code:'42501'});
  console.log('Transport timeline, legacy rows, validation, campus scope and review history passed.');
}
const db=new PGlite();
review(db).catch(error=>{console.error(error.message,error.where??'');process.exitCode=1;}).finally(()=>db.close());
