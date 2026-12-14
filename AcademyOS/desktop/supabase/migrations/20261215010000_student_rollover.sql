begin;

-- One academic year is shared across every campus. Only the service RPC can change a batch.
create table public.academyos_student_rollovers (
 id uuid primary key default gen_random_uuid(),
 workspace_id uuid not null references public.academyos_workspaces(id) on delete cascade,
 status text not null default 'preview' check (status in ('preview','approved','applied','cancelled')),
 prior_year text not null,
 name text not null,
 starts_on date not null,
 ends_on date not null check (ends_on>starts_on),
 source_snapshot jsonb not null,
 decisions jsonb not null,
 created_at timestamptz not null default clock_timestamp(),
 applied_revision integer
);
create unique index academyos_one_rollover on public.academyos_student_rollovers(workspace_id)
 where status in ('preview','approved');
create unique index academyos_rollover_revision on public.academyos_student_rollovers(workspace_id,applied_revision)
 where applied_revision is not null;
create index academyos_rollover_history on public.academyos_student_rollovers(workspace_id,created_at desc);

create table public.academyos_student_rollover_events (
 id bigint generated always as identity primary key,
 workspace_id uuid not null references public.academyos_workspaces(id) on delete cascade,
 batch_id uuid references public.academyos_student_rollovers(id) on delete cascade,
 student_id text,
 actor_id uuid not null,
 member_id text,
 actor_name text not null,
 action text not null check (action in ('read','history','preview','cancel','approve','apply')),
 occurred_at timestamptz not null default statement_timestamp()
);
create index academyos_rollover_log on public.academyos_student_rollover_events(batch_id,id)
 where student_id is null;
create index academyos_rollover_student on public.academyos_student_rollover_events(workspace_id,student_id,occurred_at desc);
alter table public.academyos_student_rollovers enable row level security;
alter table public.academyos_student_rollover_events enable row level security;
revoke all on public.academyos_student_rollovers,public.academyos_student_rollover_events
 from public,anon,authenticated,service_role;

-- Grades in setup can be selected in arbitrary order. Never infer a promotion from list order.
create function public.academyos_rollover_grade(label text) returns integer
language sql immutable set search_path='' as $$
 select case lower(btrim(label)) when 'nursery' then -2 when 'kg 1' then -1 when 'kg 2' then 0
 else (regexp_match(lower(btrim(label)), '^(?:(?:grade|class|std[.]?|year)[ ]*)?([1-9]|1[0-2])$'))[1]::integer end;
$$;

-- Derive placement, identity and seat category from the locked school record.
create function public.academyos_rollover_roster(config jsonb) returns jsonb
language sql stable set search_path='' as $$
 with classes as (
  select c,public.academyos_placement(config,c) place from jsonb_array_elements(config->'classes') c
 ), roster as (
  select s,place,c->>'id' class_id,coalesce((c->'rteStudentIds') ? r.id,false) rte
  from classes cross join lateral jsonb_array_elements_text(c->'studentIds') r(id)
  left join jsonb_array_elements(config->'students') s on s->>'id'=r.id
 )
 select coalesce(jsonb_agg(jsonb_build_object('studentId',s->>'id','name',s->>'name',
  'admissionNo',s->>'admissionNo','sourceId',class_id,'source',place,'rte',rte,
  'graduatedOn',s->>'graduatedOn') order by place->>'campus',place->>'name',s->>'name',s->>'id'),'[]') from roster;
$$;

create function public.academyos_plan_rollover(config jsonb, choices jsonb, next_name text) returns jsonb
language plpgsql set search_path='' as $$
declare
 roster jsonb:=public.academyos_rollover_roster(config);
 resolved jsonb;
 problem text;
begin
 if jsonb_typeof(choices) is distinct from 'array' or jsonb_array_length(choices) not between 1 and 10000
    or jsonb_array_length(choices)<>jsonb_array_length(roster)
    or (select count(distinct r->>'studentId') from jsonb_array_elements(choices) r)<>jsonb_array_length(choices)
    or (select count(distinct r->>'studentId') from jsonb_array_elements(roster) r)<>jsonb_array_length(roster) then
  raise exception using errcode='22023',message='Choose one outcome for every enrolled student. Check for missing or duplicate students.';
 end if;
 with classes as materialized (
   select c,public.academyos_placement(config,c) dest from jsonb_array_elements(config->'classes') c
 ), plan as (
   select s,r,dest,s#>>'{source,grade}' grade,s->>'sourceId' src,r->>'destinationId' dst
   from jsonb_array_elements(roster) s
   left join jsonb_array_elements(choices) r on s->>'studentId'=r->>'studentId'
   left join classes on c->>'id'=r->>'destinationId'
 )
 select jsonb_agg(s||jsonb_build_object('action',r->>'action','destinationId',dst,'destination',dest||jsonb_build_object('year',next_name))
   order by s#>>'{source,campus}',s#>>'{source,name}',s->>'name',s->>'studentId'),
   min(coalesce(s->>'name','a student')) filter(where
    grade is null or s->>'graduatedOn' is not null or src is distinct from r->>'sourceId' or
    (case r->>'action'
      when 'graduate' then dst is null
      when 'retain' then src=dst and dest is not null
      when 'transfer' then src<>dst and grade=dest->>'grade'
      when 'promote' then public.academyos_rollover_grade(dest->>'grade')=public.academyos_rollover_grade(grade)+1
      else false end) is not true)
 into resolved,problem from plan;
 if problem is not null then
  raise exception using errcode='22023',message='Check the current class, outcome and destination for '||problem||'.';
 end if;

 -- Count final occupancy once. A student leaving frees their old seat within the same transaction.
 with demand as (
  select r->>'destinationId' dst,count(*) total,count(*) filter(where (r->>'rte')::boolean) rte
  from jsonb_array_elements(resolved) r group by 1
 ), seats as (
  select c,total,rte,coalesce((c->>'seatCapacity')::int,1000) capacity,
    coalesce((c->>'rteReservedSeats')::int,0) reserved
  from demand join jsonb_array_elements(config->'classes') c on c->>'id'=dst
 )
 select concat_ws(' ',c->>'grade',c->>'section',c->>'stream') into problem from seats
 where total>capacity or rte>reserved or total-rte>capacity-reserved or capacity>1000 or reserved>capacity limit 1;
 if problem is not null then
  raise exception using errcode='22023',message='Check general and reserved RTE seat limits in '||problem||'.';
 end if;
 return resolved;
end;
$$;

-- Apply the complete decision set in one write. Keep identities and links for historical access.
create function public.academyos_rollover_config(config jsonb, plan jsonb, next_year jsonb)
returns jsonb language sql stable set search_path='' as $$
 with decisions as materialized (
  select r->>'studentId' sid,r->>'destinationId' dst,r#>>'{destination,campusId}' campus,
    r#>>'{destination,grade}' grade,(r->>'rte')::boolean rte from jsonb_array_elements(plan) r
 ), assignments as (
  select dst,jsonb_agg(sid order by sid) ids,jsonb_agg(sid order by sid) filter(where rte) reserved
  from decisions group by dst
 ), updated_classes as (
  select jsonb_agg(c||jsonb_build_object('studentIds',coalesce(ids,'[]'),
   'rteStudentIds',coalesce(reserved,'[]')) order by n) classes
  from jsonb_array_elements(config->'classes') with ordinality x(c,n)
  left join assignments on dst=c->>'id'
 ), locations as (
  select c,n,coalesce((select jsonb_agg(id order by id) from (
    select id from jsonb_array_elements_text(c->'studentIds') i(id)
    where not exists(select 1 from decisions where sid=id)
    union select sid from decisions where campus=c->>'id'
   ) next_roster),'[]') ids
  from jsonb_array_elements(config->'campuses') with ordinality x(c,n)
 ), updated_students as (
  select jsonb_agg(s || case when sid is null then '{}'::jsonb
   when dst is null then jsonb_build_object('graduatedOn',next_year->>'start')
   else jsonb_build_object('grade',grade) end order by n) students
  from jsonb_array_elements(config->'students') with ordinality x(s,n) left join decisions on sid=s->>'id'
 )
 select config||jsonb_build_object('academic',(config->'academic')||next_year||jsonb_build_object('holidays','[]'::jsonb),
  'students',students,'classes',classes,'campuses',(select jsonb_agg(jsonb_set(c,'{studentIds}',ids) order by n) from locations))
 from updated_classes,updated_students;
$$;

-- Return a named, immutable comparison. Never expose the full configuration snapshot.
create function public.academyos_rollover_summary(batch public.academyos_student_rollovers)
returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('id',batch.id,'status',batch.status,'name',batch.name,'priorYear',batch.prior_year,
  'start',batch.starts_on,'end',batch.ends_on,'count',jsonb_array_length(batch.decisions),
  'events',coalesce((select jsonb_agg(jsonb_build_object('name',actor_name,'at',occurred_at,'action',action) order by id)
  from public.academyos_student_rollover_events where batch_id=batch.id and student_id is null
    and action not in ('read','history')),'[]'));
$$;

create function public.academyos_student_rollover(
 p_workspace uuid,p_revision integer,p_actor uuid,p_member text,p_action text,p_payload jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 school public.academyos_workspaces;
 config jsonb;
 actor_name text;
 snapshot jsonb;
 batch public.academyos_student_rollovers;
 today date;
 starts date;
 ends date;
 label text;
 plan jsonb;
 obstruction text;
 apply_now boolean:=false;
begin
 select * into school from public.academyos_workspaces where id=p_workspace for update;
 if not found or school.revision is distinct from p_revision then
  raise exception using errcode='40001',message='The school record changed. Reload before continuing.';
 end if;
 config:=school.configuration;
 if p_member is null then
  if school.owner_id is distinct from p_actor or p_actor is null then
   raise exception using errcode='42501',message='School Admin access is required.';
  end if;
  actor_name:='School Admin';
 else
  perform public.academyos_student_register_scope(p_workspace,p_revision,p_actor,p_member);
  if exists(select 1 from jsonb_array_elements(config->'campuses') c where not exists(
    select 1 from public.academyos_approval_campuses(config,p_member) a where a=c->>'id')) then
   raise exception using errcode='42501',message='Rollover changes the whole school. Ask your School Admin or a registrar assigned to all campuses.';
  end if;
  select coalesce(nullif(m->>'name',''),p_member) into actor_name
  from jsonb_array_elements(config->'members') m where m->>'id'=p_member;
 end if;
 today:=public.academyos_transfer_today(config);
 snapshot:=jsonb_build_object('classes',config->'classes','academic',config->'academic',
  'students',config->'students','campuses',(select jsonb_agg(jsonb_build_object(
    'id',c->>'id','name',c->>'name','studentIds',c->'studentIds') order by c->>'id')
    from jsonb_array_elements(config->'campuses') c));
 if p_action='history' then
  select * into batch from public.academyos_student_rollovers where workspace_id=p_workspace and id=(p_payload->>'batchId')::uuid;
  if not found then raise exception using errcode='42501',message='Choose a batch in this school.'; end if;
  insert into public.academyos_student_rollover_events(workspace_id,batch_id,actor_id,member_id,actor_name,action)
   values(p_workspace,batch.id,p_actor,p_member,actor_name,p_action);
  return public.academyos_rollover_summary(batch)||jsonb_build_object('rows',batch.decisions);
 end if;

 select * into batch from public.academyos_student_rollovers
 where workspace_id=p_workspace and status in ('preview','approved') for update;
 if exists(select 1 from public.academyos_student_transfers where workspace_id=p_workspace
    and applied_at is null and cancelled_at is null) then
  obstruction:='Complete or cancel scheduled student transfers before rollover.';
 elsif exists(select 1 from public.academyos_report_runs where workspace_id=p_workspace and academic_year=config#>>'{academic,name}'
    and status not in ('published','discarded','withdrawn')) then
  obstruction:='Publish or discard outstanding report cards for this year first.';
 elsif exists(select 1 from jsonb_array_elements(config->'classes') c where jsonb_array_length(c->'studentIds')>0
    and public.academyos_placement(config,c) is null) then
  obstruction:='Assign a campus to every occupied class in Classes & rosters first.';
 elsif exists(select 1 from jsonb_array_elements(config->'campuses') c cross join lateral jsonb_array_elements_text(c->'studentIds') i(id)
   where not exists(select 1 from jsonb_array_elements(config->'classes') g where (g->'studentIds') ? i.id)) then
  obstruction:='Assign each campus student to a class in Classes & rosters first.';
 end if;
 if p_action='read' then
  insert into public.academyos_student_rollover_events(workspace_id,actor_id,member_id,actor_name,action)
    values(p_workspace,p_actor,p_member,actor_name,p_action);
  return jsonb_build_object('today',today,'timezone',config#>>'{school,timezone}','revision',p_revision,'academic',(config->'academic')-'holidays',
   'students',public.academyos_rollover_roster(config),
   'classes',coalesce((select jsonb_agg(public.academyos_placement(config,c)||jsonb_build_object(
     'section',c->>'section','stream',c->>'stream','capacity',coalesce((c->>'seatCapacity')::int,1000),
     'reserved',coalesce((c->>'rteReservedSeats')::int,0)) order by c->>'grade',c->>'section')
     from jsonb_array_elements(config->'classes') c where public.academyos_placement(config,c) is not null),'[]'),
   'blocker',case when batch.id is not null and snapshot<>batch.source_snapshot
      then 'The roster or year changed. Cancel this batch and create a fresh preview.' else obstruction end,
   'pending',case when batch.id is not null then public.academyos_rollover_summary(batch)||jsonb_build_object('rows',batch.decisions) end,
   'history',coalesce((select jsonb_agg(public.academyos_rollover_summary(b) order by b.created_at desc)
       from public.academyos_student_rollovers b where b.workspace_id=p_workspace and b.status in ('cancelled','applied')),'[]'));
 end if;

 if p_action='preview' then
  if batch.id is not null then raise exception using errcode='40001',message='A batch is already open. Reload it before continuing.'; end if;
  if obstruction is not null then raise exception using errcode='40001',message=obstruction; end if;
  label:=btrim(p_payload->>'name');
  starts:=(p_payload->>'start')::date;
  ends:=(p_payload->>'end')::date;
  if label is null or length(label) not between 1 and 40 or label ~ '[[:cntrl:]]'
    or lower(label)=lower(btrim(config#>>'{academic,name}')) or starts is null or ends is null
    or nullif(config#>>'{academic,end}','') is null or starts<=(config#>>'{academic,end}')::date
    or ends<=starts or ends<today or exists(select 1 from public.academyos_student_rollovers
      where workspace_id=p_workspace and status='applied' and lower(label) in (lower(name),lower(prior_year))) then
   raise exception using errcode='22023',message='Enter a new year name and dates after the current academic year.';
  end if;
  plan:=public.academyos_plan_rollover(config,p_payload->'rows',label);
  insert into public.academyos_student_rollovers(workspace_id,prior_year,name,starts_on,ends_on,source_snapshot,decisions)
   values(p_workspace,config#>>'{academic,name}',label,starts,ends,snapshot,plan) returning * into batch;
 elsif p_action in ('approve','cancel','apply') then
  if batch.id is null or batch.id is distinct from (p_payload->>'batchId')::uuid then
   raise exception using errcode='40001',message='This batch is no longer open. Reload the history.';
  end if;
  if p_action='cancel' then
   update public.academyos_student_rollovers set status='cancelled' where id=batch.id returning * into batch;
  else
   if (p_action='approve' and batch.status<>'preview') or (p_action='apply' and batch.status<>'approved') then
    raise exception using errcode='40001',message='The approval status changed. Reload this batch.';
   end if;
   if snapshot is distinct from batch.source_snapshot then
    raise exception using errcode='40001',message='The roster or academic year changed. Cancel this batch and preview again.';
   end if;
   if obstruction is not null then raise exception using errcode='40001',message=obstruction; end if;
   if today>batch.ends_on or (p_action='apply' and today<batch.starts_on) then
    raise exception using errcode='22023',message='Apply the approved batch during its academic year.';
   end if;
   if public.academyos_plan_rollover(config,batch.decisions,batch.name) is distinct from batch.decisions then
    raise exception using errcode='40001',message='The class assignments changed. Create a fresh preview.';
   end if;
   apply_now:=today>=batch.starts_on;
   -- Do not activate a year if the school clock crossed midnight during a future-only approval.
   if p_action='approve' and (p_payload->'startNow') is distinct from to_jsonb(apply_now) then
    raise exception using errcode='40001',message='Check the start date. Reload and confirm when to begin the year.';
   end if;
   if apply_now and (exists(select 1 from public.academyos_student_placements where workspace_id=p_workspace
     and (starts_on>=batch.starts_on or ends_before>batch.starts_on))
     or exists(select 1 from public.academyos_timetable_periods p join public.academyos_attendance_entries a on a.period_id=p.id
     where p.workspace_id=p_workspace and p.school_date>=batch.starts_on)) then
    raise exception using errcode='40001',message='Placements or attendance already exist on or after that date. Review the start date.';
   end if;
   update public.academyos_student_rollovers set status=case when apply_now then 'applied' else 'approved' end,
     applied_revision=case when apply_now then p_revision+1 end where id=batch.id returning * into batch;
  end if;
 else
  raise exception using errcode='22023',message='Choose a valid rollover action.';
 end if;

 insert into public.academyos_student_rollover_events(workspace_id,batch_id,actor_id,member_id,actor_name,action)
  values(p_workspace,batch.id,p_actor,p_member,actor_name,p_action);
 if apply_now then
  if p_action='approve' then
   insert into public.academyos_student_rollover_events(workspace_id,batch_id,actor_id,member_id,actor_name,action)
    values(p_workspace,batch.id,p_actor,p_member,actor_name,'apply');
  end if;
  insert into public.academyos_student_rollover_events(workspace_id,batch_id,student_id,actor_id,member_id,actor_name,action)
    select p_workspace,batch.id,r->>'studentId',p_actor,p_member,actor_name,'apply'
    from jsonb_array_elements(batch.decisions) r;
  update public.academyos_workspaces set configuration=public.academyos_rollover_config(config,batch.decisions,
    jsonb_build_object('name',batch.name,'start',batch.starts_on,'end',batch.ends_on)),
    revision=revision+1,updated_at=clock_timestamp() where id=p_workspace;
 end if;
 return jsonb_build_object('batchId',batch.id,'status',batch.status);
end;
$$;

create or replace function public.academyos_track_placements()
returns trigger language plpgsql security definer set search_path='' as $$
declare
 today date:=public.academyos_transfer_today(new.configuration);
 move public.academyos_student_transfers;
begin
 select * into move from public.academyos_student_transfers
 where workspace_id=new.id and applied_revision=new.revision;
 -- A late rollover must still take effect on its reviewed school-year boundary.
 select coalesce((select starts_on from public.academyos_student_rollovers
   where workspace_id=new.id and applied_revision=new.revision),today) into today;
 with current_rows as materialized (
  select student_id,placement from public.academyos_class_placements(new.configuration)
 ), changed as materialized (
  select p.id,coalesce(p.student_id,c.student_id) student_id,c.placement,
   case when coalesce(p.student_id,c.student_id)=move.student_id then move.effective_on else today end as change_date
  from (select * from public.academyos_student_placements where workspace_id=new.id and ends_before is null) p
  full join current_rows c on c.student_id=p.student_id
  where p.placement is distinct from c.placement
 ), closed as (
  update public.academyos_student_placements p set ends_before=greatest(p.starts_on,c.change_date)
  from changed c where p.id=c.id returning p.id
 )
 insert into public.academyos_student_placements(workspace_id,student_id,placement,starts_on,transfer_id)
 select new.id,c.student_id,c.placement,c.change_date,case when c.student_id=move.student_id then move.id end
 from changed c left join closed on closed.id=c.id where c.placement is not null;
 return new;
end;
$$;

revoke all on function public.academyos_rollover_grade(text),
 public.academyos_rollover_roster(jsonb),public.academyos_plan_rollover(jsonb,jsonb,text),
 public.academyos_rollover_config(jsonb,jsonb,jsonb),public.academyos_rollover_summary(public.academyos_student_rollovers),
 public.academyos_student_rollover(uuid,integer,uuid,text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.academyos_student_rollover(uuid,integer,uuid,text,text,jsonb) to service_role;
commit;
notify pgrst, 'reload schema';
