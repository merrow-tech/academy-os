begin;

-- A pending row holds a seat, never membership. Only the transfer functions can
-- finish/cancel it. Keep both labels, even after a class or campus is renamed.
create table public.academyos_student_transfers (
 id uuid primary key default gen_random_uuid(),
 workspace_id uuid not null references public.academyos_workspaces(id) on delete cascade,
 student_id text not null,
 source jsonb not null,
 destination jsonb not null,
 rte boolean not null,
 effective_on date not null,
 reason text not null check (length(btrim(reason)) between 1 and 300 and reason !~ '[[:cntrl:]]'),
 requested_by uuid not null,
 member_id text not null,
 requested_name text not null,
 requested_at timestamptz not null default clock_timestamp(),
 applied_at timestamptz,
 applied_revision integer,
 cancelled_at timestamptz,
 cancelled_by uuid,
 cancelled_name text,
 check (source->>'id' <> destination->>'id'),
 check (applied_at is null or cancelled_at is null)
);
alter table public.academyos_student_transfers enable row level security;
revoke all on public.academyos_student_transfers from public,anon,authenticated,service_role;
create unique index academyos_transfer_pending on public.academyos_student_transfers(workspace_id,student_id)
 where applied_at is null and cancelled_at is null;
create index academyos_transfer_history on public.academyos_student_transfers(workspace_id,student_id,effective_on desc);
create unique index academyos_transfer_revision on public.academyos_student_transfers(workspace_id,applied_revision)
 where applied_revision is not null;
create index academyos_transfer_due on public.academyos_student_transfers(effective_on,workspace_id)
 where applied_at is null and cancelled_at is null;
select public.academyos_attach_change_feed('academyos_student_transfers');

alter table public.academyos_student_register_events
 drop constraint academyos_student_register_events_action_check,
 add constraint academyos_student_register_events_action_check check (action in (
  'search','view','set_sr','link_sibling','unlink_sibling','read_identifiers','save_identifier','remove_identifier',
  'read_transfers','schedule_transfer','apply_transfer','cancel_transfer'
 )), add column transfer_id uuid;

create function public.academyos_transfer_today(config jsonb)
returns date language sql stable set search_path='' as $$
 select (now() at time zone coalesce(
   (select name from public.academyos_timezone_names where name=config#>>'{school,timezone}'),'UTC'))::date;
$$;

create function public.academyos_placement(config jsonb,cls jsonb)
returns jsonb language sql immutable set search_path='' as $$
 select jsonb_build_object('id',cls->>'id','campusId',c->>'id','campus',c->>'name',
   'grade',cls->>'grade','year',config#>>'{academic,name}',
   'name',concat_ws(' ',cls->>'grade',cls->>'section',nullif(cls->>'stream','')))
 from jsonb_array_elements(config->'campuses') c where c->>'id'=cls->>'campusId';
$$;

-- Keep effective-dated placements independent of mutable workspace labels.
-- A null start means an imported placement predates the available history.
create table public.academyos_student_placements (
 id uuid primary key default gen_random_uuid(),
 workspace_id uuid not null references public.academyos_workspaces(id) on delete cascade,
 student_id text not null,
 placement jsonb not null,
 starts_on date,
 ends_before date,
 recorded_at timestamptz not null default clock_timestamp(),
 transfer_id uuid,
 check(ends_before is null or starts_on is null or ends_before>=starts_on)
);
create unique index academyos_placement_current on public.academyos_student_placements(workspace_id,student_id)
 where ends_before is null;
create index academyos_placement_student on public.academyos_student_placements(workspace_id,student_id,recorded_at desc);
create index academyos_placement_class on public.academyos_student_placements(workspace_id,(placement->>'id'),ends_before);
alter table public.academyos_student_placements enable row level security;
revoke all on public.academyos_student_placements from public,anon,authenticated,service_role;

create function public.academyos_class_placements(config jsonb)
returns table(student_id text,placement jsonb) language sql immutable set search_path='' as $$
 with classes as materialized (
  select c->'studentIds' ids,public.academyos_placement(config,c) snapshot
  from jsonb_array_elements(config->'classes') c
 )
 select s.id,snapshot from classes cross join lateral jsonb_array_elements_text(ids) s(id)
 where snapshot is not null;
$$;

-- Use the original admission date only when it matches the existing section.
-- Hold off roster writes between the snapshot and installation of the triggers.
lock table public.academyos_workspaces in share row exclusive mode;
insert into public.academyos_student_placements(workspace_id,student_id,placement,starts_on)
select w.id,p.student_id,p.placement,
 (e.recorded_at at time zone coalesce(z.name,'UTC'))::date
from public.academyos_workspaces w cross join lateral public.academyos_class_placements(w.configuration) p
left join public.academyos_timezone_names z on z.name=w.configuration#>>'{school,timezone}'
left join public.academyos_admissions a on a.workspace_id=w.id and a.id::text=p.student_id
 and a.enrolled_class_id=p.placement->>'id' and a.stage='admitted'
left join public.academyos_admission_events e on e.admission_id=a.id and e.stage='admitted'
on conflict do nothing;

-- Imports, school setup, admissions and transfers all write the same workspace roster.
create function public.academyos_track_placements()
returns trigger language plpgsql security definer set search_path='' as $$
declare
 today date:=public.academyos_transfer_today(new.configuration);
 move public.academyos_student_transfers;
begin
 select * into move from public.academyos_student_transfers
 where workspace_id=new.id and applied_revision=new.revision;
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
create trigger academyos_track_initial_placements after insert on public.academyos_workspaces
 for each row execute function public.academyos_track_placements();
create trigger academyos_track_placements after update of configuration on public.academyos_workspaces
 for each row when (old.configuration->'classes' is distinct from new.configuration->'classes'
  or old.configuration->'campuses' is distinct from new.configuration->'campuses'
  or old.configuration#>>'{academic,name}' is distinct from new.configuration#>>'{academic,name}')
 execute function public.academyos_track_placements();

-- Use the same ceiling and separate RTE / general pools as Admissions.
create function public.academyos_transfer_seats(p_workspace uuid,cls jsonb,is_rte boolean)
returns integer language sql stable set search_path='' as $$
 with counts as (
  select coalesce((cls->>'seatCapacity')::int,1000) capacity,
   coalesce((cls->>'rteReservedSeats')::int,0) reserved,
   coalesce(jsonb_array_length(cls->'studentIds'),0) occupied,
   coalesce(jsonb_array_length(cls->'rteStudentIds'),0) used_rte,
   count(*) held,count(*) filter(where rte=is_rte) held_pool
  from public.academyos_student_transfers
  where workspace_id=p_workspace and destination->>'id'=cls->>'id'
    and applied_at is null and cancelled_at is null
 )
 select least(capacity-occupied-held,
  (case when is_rte then reserved-used_rte else capacity-reserved-occupied+used_rte end)-held_pool)::int
 from counts;
$$;

-- Also protect reservations from new admissions, imports and setup changes.
create function public.academyos_guard_transfer_seats()
returns trigger language plpgsql security definer set search_path='' as $$
declare
 t public.academyos_student_transfers;
 src jsonb;
 dst jsonb;
begin
 for t in select * from public.academyos_student_transfers
  where workspace_id=new.id and applied_at is null and cancelled_at is null
 loop
  select c into src from jsonb_array_elements(new.configuration->'classes') c where c->>'id'=t.source->>'id';
  select c into dst from jsonb_array_elements(new.configuration->'classes') c where c->>'id'=t.destination->>'id';
  if public.academyos_placement(new.configuration,src) is distinct from t.source
    or public.academyos_placement(new.configuration,dst) is distinct from t.destination
    or not coalesce((src->'studentIds') ? t.student_id,false)
    or coalesce((src->'rteStudentIds') ? t.student_id,false)<>t.rte
    or not exists(select 1 from jsonb_array_elements(new.configuration->'students') s where s->>'id'=t.student_id)
    or nullif(new.configuration#>>'{academic,end}','')::date < t.effective_on
    or nullif(new.configuration#>>'{academic,start}','')::date > t.effective_on then
   raise exception using errcode='40001',message='Cancel the scheduled transfer before changing this placement.';
  end if;
  if public.academyos_transfer_seats(new.id,dst,t.rte)<0 then
   raise exception using errcode='40001',message='This seat is held for a scheduled transfer. Choose another section.';
  end if;
 end loop;
 return new;
end;
$$;
create trigger academyos_guard_transfer_seats before update of configuration on public.academyos_workspaces
 for each row when (old.configuration is distinct from new.configuration)
 execute function public.academyos_guard_transfer_seats();

create function public.academyos_transfer_holds(p_workspace uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_object_agg(class_id,jsonb_build_object('general',general,'rte',rte_count)),'{}')
 from (
  select destination->>'id' class_id,count(*) filter(where not rte) general,count(*) filter(where rte) rte_count
  from public.academyos_student_transfers where workspace_id=p_workspace and applied_at is null and cancelled_at is null
  group by 1
 ) holds;
$$;

create function public.academyos_read_student_transfers(
 p_workspace uuid,p_revision integer,p_actor uuid,p_member text,p_student text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 config jsonb:=public.academyos_student_register_scope(p_workspace,p_revision,p_actor,p_member);
 campuses text[]:=array(select public.academyos_approval_campuses(config,p_member));
 src jsonb;
 is_rte boolean;
begin
 if not exists(select 1 from public.academyos_student_register_roster(config,campuses,array[p_student])) then
  raise exception using errcode='42501',message='Choose an enrolled student at your assigned campuses.';
 end if;
 select c into src from jsonb_array_elements(config->'classes') c
 where (c->'studentIds') ? p_student and c->>'campusId'=any(campuses);
 is_rte:=coalesce((src->'rteStudentIds') ? p_student,false);
 insert into public.academyos_student_register_events(workspace_id,actor_id,member_id,action,student_ids)
 values(p_workspace,p_actor,p_member,'read_transfers',array[p_student]);
 return jsonb_build_object('current',public.academyos_placement(config,src),'rte',is_rte,
  'today',public.academyos_transfer_today(config),'yearEnd',nullif(config#>>'{academic,end}',''),'revision',p_revision,
  'yearStart',nullif(config#>>'{academic,start}',''),
  'placements',coalesce((
    select jsonb_agg(placement||jsonb_build_object('startsOn',starts_on,'endsOn',ends_before-1)
      order by recorded_at desc)
    from public.academyos_student_placements where workspace_id=p_workspace and student_id=p_student
      and placement->>'campusId'=any(campuses) and (ends_before is null or starts_on is null or starts_on<ends_before)
  ),'[]'),
  'destinations',coalesce((
   select jsonb_agg(public.academyos_placement(config,c)||jsonb_build_object('capacity',c->'seatCapacity',
     'available',greatest(0,public.academyos_transfer_seats(p_workspace,c,is_rte))) order by c->>'section',c->>'stream')
   from jsonb_array_elements(config->'classes') c
   where c->>'campusId'=any(campuses) and c->>'grade'=src->>'grade' and c->>'id'<>src->>'id'
  ),'[]'),
  'pending',exists(select 1 from public.academyos_student_transfers where workspace_id=p_workspace
   and student_id=p_student and applied_at is null and cancelled_at is null),
  'history',coalesce((
   select jsonb_agg(jsonb_build_object('id',id,'source',source,'destination',destination,'reason',reason,
    'effectiveOn',effective_on,'requestedBy',requested_name,'requestedAt',requested_at,'appliedAt',applied_at,
    'cancelledAt',cancelled_at,'cancelledBy',cancelled_name) order by requested_at desc,id)
   from public.academyos_student_transfers where workspace_id=p_workspace and student_id=p_student
   and source->>'campusId'=any(campuses) and destination->>'campusId'=any(campuses)
  ),'[]'));
end;
$$;

-- Both the scheduler and same-day requests acquire the workspace lock first.
create function public.academyos_apply_student_transfer(p_workspace uuid,p_transfer uuid)
returns void language plpgsql set search_path='' as $$
declare
 config jsonb;
 t public.academyos_student_transfers;
 src jsonb;
 dst jsonb;
begin
 select configuration into config from public.academyos_workspaces where id=p_workspace for update;
 select * into t from public.academyos_student_transfers where workspace_id=p_workspace and id=p_transfer
  and applied_at is null and cancelled_at is null and effective_on<=public.academyos_transfer_today(config) for update;
 if not found then return; end if;
 select c into src from jsonb_array_elements(config->'classes') c where c->>'id'=t.source->>'id';
 select c into dst from jsonb_array_elements(config->'classes') c where c->>'id'=t.destination->>'id';
 if public.academyos_placement(config,src) is distinct from t.source
   or public.academyos_placement(config,dst) is distinct from t.destination
   or not coalesce((src->'studentIds') ? t.student_id,false)
   or coalesce((dst->'studentIds') ? t.student_id,false)
   or public.academyos_transfer_seats(p_workspace,dst,t.rte)<0 then
  raise exception using errcode='40001',message='The student placement or seat availability changed. Refresh the record.';
 end if;

 src:=jsonb_set(src,'{studentIds}',(src->'studentIds')-t.student_id);
 dst:=jsonb_set(dst,'{studentIds}',coalesce(dst->'studentIds','[]')||to_jsonb(t.student_id));
 if t.rte then
  src:=jsonb_set(src,'{rteStudentIds}',(src->'rteStudentIds')-t.student_id);
  dst:=jsonb_set(dst,'{rteStudentIds}',coalesce(dst->'rteStudentIds','[]')||to_jsonb(t.student_id));
 end if;
 config:=jsonb_set(config,'{classes}',(
  select jsonb_agg(case c->>'id' when src->>'id' then src when dst->>'id' then dst else c end order by n)
  from jsonb_array_elements(config->'classes') with ordinality a(c,n)));
 config:=jsonb_set(config,'{campuses}',(
  select jsonb_agg(case when c->>'id'=dst->>'campusId' then
     jsonb_set(c,'{studentIds}',(coalesce(c->'studentIds','[]')-t.student_id)||to_jsonb(t.student_id))
    when (c->'studentIds') ? t.student_id then jsonb_set(c,'{studentIds}',(c->'studentIds')-t.student_id)
    else c end order by n)
  from jsonb_array_elements(config->'campuses') with ordinality a(c,n)));
 update public.academyos_student_transfers set applied_at=clock_timestamp(),
  applied_revision=(select revision+1 from public.academyos_workspaces where id=p_workspace) where id=t.id;
 update public.academyos_workspaces set configuration=config,revision=revision+1,updated_at=now() where id=p_workspace;
 insert into public.academyos_student_register_events(workspace_id,actor_id,member_id,action,student_ids,transfer_id)
 values(p_workspace,(select id from auth.users where id=t.requested_by),t.member_id,'apply_transfer',array[t.student_id],t.id);
end;
$$;

create function public.academyos_write_student_transfer(
 p_workspace uuid,p_revision integer,p_actor uuid,p_member text,p_student text,
 p_source text,p_destination text,p_effective date,p_reason text,p_cancel uuid
) returns void language plpgsql security definer set search_path='' as $$
declare
 config jsonb;
 campuses text[];
 actor_name text;
 today date;
 src jsonb;
 dst jsonb;
 is_rte boolean;
 transfer uuid;
begin
 perform 1 from public.academyos_workspaces where id=p_workspace for update;
 config:=public.academyos_student_register_scope(p_workspace,p_revision,p_actor,p_member);
 campuses:=array(select public.academyos_approval_campuses(config,p_member));
 today:=public.academyos_transfer_today(config);
 select coalesce(nullif(m->>'name',''),p_member) into actor_name
  from jsonb_array_elements(config->'members') m where m->>'id'=p_member;
 if not exists(select 1 from public.academyos_student_register_roster(config,campuses,array[p_student])) then
  raise exception using errcode='42501',message='Choose an enrolled student at your assigned campuses.';
 end if;
 if p_cancel is not null then
  update public.academyos_student_transfers set cancelled_at=clock_timestamp(),cancelled_by=p_actor,cancelled_name=actor_name
   where id=p_cancel and workspace_id=p_workspace and student_id=p_student and applied_at is null and cancelled_at is null
   and source->>'campusId'=any(campuses) and destination->>'campusId'=any(campuses);
  if not found then
   raise exception using errcode='40001',message='This transfer is no longer available. Refresh the record.';
  end if;
  insert into public.academyos_student_register_events(workspace_id,actor_id,member_id,action,student_ids,transfer_id)
  values(p_workspace,p_actor,p_member,'cancel_transfer',array[p_student],p_cancel);
  return;
 end if;
 select c into src from jsonb_array_elements(config->'classes') c
  where c->>'id'=p_source and c->>'campusId'=any(campuses) and (c->'studentIds') ? p_student;
 select c into dst from jsonb_array_elements(config->'classes') c
  where c->>'id'=p_destination and c->>'campusId'=any(campuses);
 if src is null or dst is null then
  raise exception using errcode='42501',message='Choose a current and destination class at your assigned campuses.';
 end if;
 if p_source=p_destination or src->>'grade' is distinct from dst->>'grade' then
  raise exception using errcode='22023',message='Choose another section in the same grade.';
 end if;
 if p_effective is null or p_effective<today or p_effective>nullif(config#>>'{academic,end}','')::date
   or p_effective<nullif(config#>>'{academic,start}','')::date then
  raise exception using errcode='22023',message='Choose today or a future school date within this academic year.';
 end if;
 if p_reason is null or length(btrim(p_reason)) not between 1 and 300 or p_reason ~ '[[:cntrl:]]' then
  raise exception using errcode='22023',message='Enter a reason of up to 300 characters.';
 end if;
 if exists(select 1 from public.academyos_student_transfers where workspace_id=p_workspace and student_id=p_student
   and cancelled_at is null and (applied_at is null or effective_on>=p_effective)) then
  raise exception using errcode='40001',message='A transfer is pending or already effective on this date. Refresh the record.';
 end if;
 if p_effective=today and exists(
  select 1 from public.academyos_timetable_periods p join public.academyos_attendance_entries e on e.period_id=p.id
  where p.workspace_id=p_workspace and p.school_date=today and e.student_id=p_student
 ) then
  raise exception using errcode='40001',message='Attendance is already recorded today. Choose a later date.';
 end if;
 is_rte:=coalesce((src->'rteStudentIds') ? p_student,false);
 if public.academyos_transfer_seats(p_workspace,dst,is_rte)<=0 then
  raise exception using errcode='40001',message='No seats are available in this category. Choose another section.';
 end if;
 insert into public.academyos_student_transfers(workspace_id,student_id,source,destination,rte,effective_on,
  reason,requested_by,member_id,requested_name)
 values(p_workspace,p_student,public.academyos_placement(config,src),public.academyos_placement(config,dst),
  is_rte,p_effective,btrim(p_reason),p_actor,p_member,actor_name) returning id into transfer;
 insert into public.academyos_student_register_events(workspace_id,actor_id,member_id,action,student_ids,transfer_id)
 values(p_workspace,p_actor,p_member,'schedule_transfer',array[p_student],transfer);
 if p_effective=today then perform public.academyos_apply_student_transfer(p_workspace,transfer); end if;
end;
$$;

create function public.academyos_run_student_transfers()
returns void language plpgsql set search_path='' as $$
declare item record;
begin
 for item in select t.workspace_id,t.id from public.academyos_student_transfers t
  join public.academyos_workspaces w on w.id=t.workspace_id
  where t.applied_at is null and t.cancelled_at is null and t.effective_on<=public.academyos_transfer_today(w.configuration)
  order by t.workspace_id,t.effective_on,t.id
 loop
  begin
   perform public.academyos_apply_student_transfer(item.workspace_id,item.id);
  exception when others then
   -- Keep the reservation and retry on the next run without blocking other schools.
   raise warning 'Could not apply transfer % (%)',item.id,sqlstate;
  end;
 end loop;
end;
$$;

-- Use the school date for both attendance entry and historical review.
-- Only the assigned teacher's server route can request a period roster.
create function public.academyos_period_roster(
 p_workspace uuid,p_revision integer,p_period uuid,p_period_revision integer,p_member text
) returns text[] language plpgsql security definer set search_path='' as $$
declare
 config jsonb;
 period public.academyos_timetable_periods;
 cls jsonb;
begin
 select configuration into config from public.academyos_workspaces where id=p_workspace and revision=p_revision for share;
 select * into period from public.academyos_timetable_periods where id=p_period and workspace_id=p_workspace
  and revision=p_period_revision and coalesce(cover_teacher_member_id,teacher_member_id)=p_member for share;
 if config is null or period.id is null then
  raise exception using errcode='40001',message='School assignments changed. Reload the register.';
 end if;
 select c into cls from jsonb_array_elements(config->'classes') c where c->>'id'=period.class_id;
 -- Never submit an outgoing roster during the brief interval before cron runs.
 if exists(select 1 from public.academyos_student_transfers
   where workspace_id=p_workspace and applied_at is null and cancelled_at is null
    and effective_on<=least(period.school_date,public.academyos_transfer_today(config))
    and period.class_id in (source->>'id',destination->>'id')) then
  raise exception using errcode='40001',message='A scheduled transfer is taking effect. Reload the register in a minute.';
 end if;
 if period.school_date>=public.academyos_transfer_today(config) or public.academyos_placement(config,cls) is null then
  return array(select jsonb_array_elements_text(cls->'studentIds'));
 end if;
 return array(select distinct student_id from public.academyos_student_placements
  where workspace_id=p_workspace and placement->>'id'=period.class_id and placement->>'campusId'=cls->>'campusId'
  and (starts_on is null or starts_on<=period.school_date) and (ends_before is null or period.school_date<ends_before)
  order by student_id);
end;
$$;

create or replace function public.academyos_attendance_approved_leave(
 p_workspace uuid,p_revision integer,p_period uuid,p_period_revision integer,p_member text
) returns text[] language plpgsql security definer set search_path='' as $$
declare
 ids text[]:=public.academyos_period_roster(p_workspace,p_revision,p_period,p_period_revision,p_member);
begin
 return array(
  select r.student_id from public.academyos_student_leave_requests r
  join public.academyos_timetable_periods p on p.id=p_period and p.workspace_id=r.workspace_id
  where r.workspace_id=p_workspace and r.status='approved' and r.student_id=any(ids)
   and p.school_date between r.starts_on and r.ends_on
 );
end;
$$;

revoke all on function public.academyos_transfer_today(jsonb),public.academyos_placement(jsonb,jsonb),
 public.academyos_attendance_approved_leave(uuid,integer,uuid,integer,text),
 public.academyos_class_placements(jsonb),public.academyos_track_placements(),
 public.academyos_transfer_seats(uuid,jsonb,boolean),public.academyos_guard_transfer_seats(),
 public.academyos_apply_student_transfer(uuid,uuid),public.academyos_run_student_transfers(),
 public.academyos_transfer_holds(uuid),public.academyos_period_roster(uuid,integer,uuid,integer,text),
 public.academyos_read_student_transfers(uuid,integer,uuid,text,text),
 public.academyos_write_student_transfer(uuid,integer,uuid,text,text,text,text,date,text,uuid)
 from public,anon,authenticated,service_role;
grant execute on function public.academyos_transfer_holds(uuid),public.academyos_period_roster(uuid,integer,uuid,integer,text),
 public.academyos_attendance_approved_leave(uuid,integer,uuid,integer,text),
 public.academyos_read_student_transfers(uuid,integer,uuid,text,text) to service_role;
notify pgrst,'reload schema';
commit;
