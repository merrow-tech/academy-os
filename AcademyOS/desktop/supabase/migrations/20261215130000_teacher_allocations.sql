begin;

-- The school row serializes both legacy class edits and dated allocations.
-- Store plans separately: the workspace is always a projection of *current*
-- assignments, so future allocations cannot grant access to an existing API.
alter table public.academyos_workspaces add column teacher_allocations_due_at timestamptz;
create index academyos_teacher_allocations_due on public.academyos_workspaces(teacher_allocations_due_at)
 where teacher_allocations_due_at is not null;

create table public.academyos_teacher_allocations (
 workspace_id uuid not null references public.academyos_workspaces(id) on delete cascade,
 id uuid not null default gen_random_uuid(),
 class_id text not null,
 teacher_id text not null,
 subject text not null, -- empty for the sole class teacher
 periods integer not null default 0 check (periods between 0 and 100),
 starts_on date, -- null only for existing class assignments without a declared start
 ends_on date, -- inclusive
 cancelled_at timestamptz,
 position bigint generated always as identity,
 primary key(workspace_id,id),
 check (starts_on is null or (ends_on is not null and ends_on>=starts_on))
);
create index academyos_teacher_allocations_lookup
 on public.academyos_teacher_allocations(workspace_id,class_id,subject,ends_on) where cancelled_at is null;

-- Names and both versions of the assignment are frozen at the time of the
-- action. Deleting a class or changing a member's name cannot erase history.
create table public.academyos_teacher_allocation_events (
 workspace_id uuid not null references public.academyos_workspaces(id) on delete cascade,
 id bigint generated always as identity,
 actor_id uuid,
 actor text not null,
 recorded_at timestamptz not null default clock_timestamp(),
 action text not null check (action in ('imported','assigned','replaced','cancelled','ended')),
 class_name text not null,
 teacher_name text not null,
 allocation jsonb not null,
 previous jsonb,
 previous_teacher_name text,
 primary key(workspace_id,id)
);
alter table public.academyos_teacher_allocations enable row level security;
alter table public.academyos_teacher_allocation_events enable row level security;
revoke all on public.academyos_teacher_allocations,public.academyos_teacher_allocation_events
 from public,anon,authenticated,service_role;
revoke all on sequence public.academyos_teacher_allocations_position_seq,public.academyos_teacher_allocation_events_id_seq
 from public,anon,authenticated,service_role;

create function public.academyos_allocation_snapshot(a public.academyos_teacher_allocations)
returns jsonb language sql stable strict set search_path='' as $$
 select jsonb_build_object('id',a.id,'classId',a.class_id,'teacherId',a.teacher_id,
   'subject',a.subject,'periods',a.periods,'startsOn',a.starts_on,'endsOn',a.ends_on);
$$;

create function public.academyos_record_allocation(
 cfg jsonb,actor_id uuid,actor text,action text,a public.academyos_teacher_allocations,
 prior public.academyos_teacher_allocations default null
) returns void language sql set search_path='' as $$
 insert into public.academyos_teacher_allocation_events(
   workspace_id,actor_id,actor,action,class_name,teacher_name,allocation,previous,previous_teacher_name)
 values(a.workspace_id,actor_id,actor,action,
   coalesce((select nullif(btrim(concat_ws(' ',c->>'grade',c->>'section',c->>'stream')),'')
     from jsonb_array_elements(cfg->'classes') c where c->>'id'=a.class_id limit 1),'Former class'),
   coalesce((select m->>'name' from jsonb_array_elements(cfg->'members') m where m->>'id'=a.teacher_id limit 1),'Former teacher'),
   public.academyos_allocation_snapshot(a),public.academyos_allocation_snapshot(prior),
   (select m->>'name' from jsonb_array_elements(cfg->'members') m where m->>'id'=prior.teacher_id limit 1));
$$;

create function public.academyos_allocation_pairs(cfg jsonb)
returns table(class_id text,teacher_id text,subject text) language sql immutable set search_path='' as $$
 select c->>'id',c->>'classTeacherId','' from jsonb_array_elements(cfg->'classes') c
 where nullif(c->>'classTeacherId','') is not null
 union all
 select c->>'id',t->>'memberId',t->>'subject' from jsonb_array_elements(cfg->'classes') c
 cross join lateral jsonb_array_elements(c->'subjectTeachers') t
 where nullif(t->>'memberId','') is not null and nullif(t->>'subject','') is not null;
$$;

create function public.academyos_allocation_subject(cfg jsonb,cls jsonb,subject text)
returns boolean language sql immutable set search_path='' as $$
 select subject='' or (
   (cfg#>'{academic,subjects}') ? subject and not exists(
     select 1 from jsonb_array_elements(cfg#>'{academic,subjectProfiles}') p
     where p->>'name'=subject and not exists (
       select 1 from jsonb_array_elements(p->'offerings') o where o->>'grade'=cls->>'grade'
     )
   )
 );
$$;

-- Only the current roster and server-maintained role assignments confer eligibility.
-- A value in a submitted additionalRoles field is never sufficient.
create function public.academyos_allocation_teachers(cfg jsonb)
returns table(campus_id text,teacher_id text) language sql immutable set search_path='' as $$
 with placements as (
   select c->>'id' site,person
   from jsonb_array_elements(cfg->'campuses') c
   cross join lateral jsonb_array_elements_text(c->'staffIds') person
   union
   select c->>'id',c->>'inChargeId' from jsonb_array_elements(cfg->'campuses') c
 ), additional as (
   select a->>'memberId' member from jsonb_array_elements(cfg->'roleAssignments') a
   where a->'roles' ? 'Teacher'
 )
 select p.site,p.person from placements p join jsonb_array_elements(cfg->'members') m on m->>'id'=p.person
 where m->>'status'='Active' and (m->>'role'='Teacher' or p.person in (select member from additional));
$$;

-- Close a row without throwing away its original snapshot. Cutting from the
-- first day (or sooner) cancels the allocation rather than making an empty range.
create function public.academyos_close_allocation(
 a public.academyos_teacher_allocations,cut date,cfg jsonb,actor_id uuid,actor text,replacing boolean
) returns void language plpgsql set search_path='' as $$
declare
 result public.academyos_teacher_allocations;
begin
 if a.starts_on>=cut then
   update public.academyos_teacher_allocations set cancelled_at=clock_timestamp()
   where workspace_id=a.workspace_id and id=a.id returning * into result;
 else
   update public.academyos_teacher_allocations set ends_on=cut-1
   where workspace_id=a.workspace_id and id=a.id returning * into result;
 end if;
 if not replacing then
   perform public.academyos_record_allocation(cfg,actor_id,actor,
     case when result.cancelled_at is null then 'ended' else 'cancelled' end,result,a);
 end if;
end;
$$;

-- Populate legacy assignments once without modifying any existing configuration.
-- An existing class editor or invitation only adds NEW pairs. An unchanged
-- assignment must keep its dates and workload, including a scheduled handover.
create function public.academyos_import_allocations(
 school uuid,cfg jsonb,prior jsonb,actor uuid
) returns void language plpgsql set search_path='' as $$
declare
 added public.academyos_teacher_allocations;
 who text:=case when actor is null then 'School register' else public.academyos_period_owner_name(cfg) end;
begin
 for added in
   with additions as (
     select p.class_id,p.teacher_id,p.subject,min(p.ordinality) seq
     from public.academyos_allocation_pairs(cfg) with ordinality p
     left join public.academyos_allocation_pairs(prior) o using(class_id,teacher_id,subject)
     where o.teacher_id is null
     group by p.class_id,p.teacher_id,p.subject
   )
   insert into public.academyos_teacher_allocations(workspace_id,class_id,teacher_id,subject,ends_on)
   select school,n.class_id,n.teacher_id,n.subject,(
     select min(a.starts_on)-1 from public.academyos_teacher_allocations a
     where a.workspace_id=school and a.class_id=n.class_id and a.cancelled_at is null
       and lower(a.subject)=lower(n.subject) and (n.subject='' or n.teacher_id=a.teacher_id)
       and a.starts_on>public.academyos_transfer_today(cfg)
   ) from additions n order by n.seq
   returning *
 loop
   perform public.academyos_record_allocation(cfg,actor,who,case when actor is null then 'imported' else 'assigned' end,added);
 end loop;
end;
$$;

do $$
declare school record;
begin
 for school in select id,configuration from public.academyos_workspaces where configuration->'classes'<>'[]'
 loop
   perform public.academyos_import_allocations(school.id,school.configuration,null,null);
 end loop;
end;
$$;

create function public.academyos_initial_allocations()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 perform public.academyos_import_allocations(new.id,new.configuration,null,null);
 return new;
end;
$$;
create trigger academyos_initial_allocations after insert on public.academyos_workspaces
 for each row when(new.configuration->'classes'<>'[]') execute function public.academyos_initial_allocations();

-- The following BEFORE trigger executes in the same transaction as a school
-- save or allocation write. Only user changes to the existing visible pairs
-- affect the plans. Date rollovers re-project from the ledger without treating
-- the departing teacher as an explicit user edit.
create function public.academyos_project_teacher_allocations()
returns trigger language plpgsql security definer set search_path='' as $$
declare
 cfg jsonb:=new.configuration;
 today date:=public.academyos_transfer_today(cfg);
 item record;
 mapped jsonb;
 boundary date;
begin
 if cfg is distinct from old.configuration then
   if old.teacher_allocations_due_at<=now() and exists(
      (select * from public.academyos_allocation_pairs(cfg)
       except select * from public.academyos_allocation_pairs(old.configuration))
      union all
      (select * from public.academyos_allocation_pairs(old.configuration)
       except select * from public.academyos_allocation_pairs(cfg))
   ) then
     raise exception using errcode='40001',message='Teaching assignments changed. Refresh the school before saving.';
   end if;

   -- Removed classes, lost roles, and campus moves cancel later grants too.
   -- Preserve grandfathered pairs (including pending invites) until explicitly
   -- removed, revoked or a previously valid campus/role assignment is lost.
   for item in
     with removed as (
       select * from public.academyos_allocation_pairs(old.configuration)
       except select * from public.academyos_allocation_pairs(cfg)
     ), eligible as materialized (select * from public.academyos_allocation_teachers(cfg)),
     former as materialized (select * from public.academyos_allocation_teachers(old.configuration))
     select a as plan,
       r.teacher_id is not null and (a.starts_on is null or a.starts_on<=today) as removed,
       c is null or m is null or m->>'status'='Revoked' or
       (e.teacher_id is null and (a.starts_on is not null or f.teacher_id is not null)) as ineligible,
       public.academyos_allocation_subject(cfg,c,a.subject) as offered
     from public.academyos_teacher_allocations a
     left join jsonb_array_elements(cfg->'classes') c on c->>'id'=a.class_id
     left join jsonb_array_elements(old.configuration->'classes') prior on prior->>'id'=a.class_id
     left join jsonb_array_elements(cfg->'members') m on m->>'id'=a.teacher_id
     left join removed r using(class_id,teacher_id,subject)
     left join eligible e on e.teacher_id=a.teacher_id and e.campus_id=c->>'campusId'
     left join former f on f.teacher_id=a.teacher_id and f.campus_id=prior->>'campusId'
     where a.workspace_id=new.id and a.cancelled_at is null and (a.ends_on is null or a.ends_on>=today)
   loop
     if item.removed or item.ineligible then
       perform public.academyos_close_allocation(item.plan,today,old.configuration,new.owner_id,
         public.academyos_period_owner_name(cfg),false);
     elsif (item.plan).starts_on is not null and item.offered is not true then
       raise exception using errcode='P0001',message='Update scheduled teacher allocations before changing the subjects offered for this grade.';
     end if;
   end loop;
   perform public.academyos_import_allocations(new.id,cfg,old.configuration,new.owner_id);
 end if;

 -- SchoolClass accepts at most 50 subject assignments. Check the peak at
 -- every upcoming boundary, without counting non-overlapping terms together.
 if exists(
   with edges as (
     select a.class_id,b.d,b.delta
     from public.academyos_teacher_allocations a
     cross join lateral (values (greatest(a.starts_on,today),1),(a.ends_on+1,-1)) b(d,delta)
     where a.workspace_id=new.id and a.cancelled_at is null and a.subject<>'' and b.d is not null
       and (a.ends_on is null or a.ends_on>=today)
   ), peaks as (
     select sum(delta) over (partition by class_id order by d) n from edges
   ) select 1 from peaks where n>50
 ) then
   raise exception using errcode='P0001',message='A class can have at most 50 subject teachers on any day. Review Teacher allocations.';
 end if;

 -- Never replace a class, student roster, or unrelated workspace key. Preserve
 -- the original subject order on unrelated saves and append new pairs last.
 with active as (
   select a.class_id,
     max(a.teacher_id) filter(where a.subject='') lead_teacher,
     jsonb_agg(jsonb_build_object('memberId',a.teacher_id,'subject',a.subject) order by a.position)
       filter(where a.subject<>'') subjects
   from public.academyos_teacher_allocations a
   where a.workspace_id=new.id and a.cancelled_at is null
     and (a.starts_on is null or a.starts_on<=today) and (a.ends_on is null or a.ends_on>=today)
   group by a.class_id
 ), projected as (
   select c,n,
     case when lead_teacher is not distinct from nullif(c->>'classTeacherId','') then c
       when lead_teacher is null then c-'classTeacherId'
       else c||jsonb_build_object('classTeacherId',lead_teacher) end as updated,
     coalesce(subjects,'[]') subjects
   from jsonb_array_elements(cfg->'classes') with ordinality x(c,n)
   left join active on class_id=c->>'id'
 )
 select jsonb_agg(case when coalesce(c->'subjectTeachers','[]') @> subjects and
     coalesce(c->'subjectTeachers','[]') <@ subjects then updated
   else updated||jsonb_build_object('subjectTeachers',subjects) end order by n)
 into mapped from projected;
 if mapped is not null and mapped is distinct from cfg->'classes' then
   new.configuration:=jsonb_set(cfg,'{classes}',mapped);
 end if;

 select min(d) into boundary from public.academyos_teacher_allocations a
 cross join lateral (values(a.starts_on),(a.ends_on+1)) b(d)
 where a.workspace_id=new.id and a.cancelled_at is null and b.d>today;
 new.teacher_allocations_due_at:=boundary::timestamp at time zone coalesce(
   (select name from public.academyos_timezone_names where name=cfg#>>'{school,timezone}'),'UTC');
 return new;
end;
$$;

create trigger academyos_apply_teacher_allocations before update of configuration
 on public.academyos_workspaces for each row when (
   new.teacher_allocations_due_at<=now()
   or old.configuration->'classes' is distinct from new.configuration->'classes'
   or old.configuration->'members' is distinct from new.configuration->'members'
   or old.configuration->'roleAssignments' is distinct from new.configuration->'roleAssignments'
   or old.configuration->'campuses' is distinct from new.configuration->'campuses'
   or old.configuration#>'{school,timezone}' is distinct from new.configuration#>'{school,timezone}'
   or old.configuration#>'{academic,subjects}' is distinct from new.configuration#>'{academic,subjects}'
   or old.configuration#>'{academic,subjectProfiles}' is distinct from new.configuration#>'{academic,subjectProfiles}'
 ) execute function public.academyos_project_teacher_allocations();

-- Catch up at request time as well as through cron. UPDATE's predicate is
-- rechecked after waiting on a concurrent writer, so a boundary runs only once.
create function public.academyos_refresh_teacher_allocations(p_workspace uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 update public.academyos_workspaces
 set configuration=configuration,revision=revision+1,updated_at=now()
 where id=p_workspace and teacher_allocations_due_at<=now();
 return found;
end;
$$;

create function public.academyos_run_teacher_allocations()
returns void language plpgsql set search_path='' as $$
declare school uuid;
begin
 for school in
   select id from public.academyos_workspaces where teacher_allocations_due_at<=now() order by id
   for no key update skip locked
 loop
   begin
     perform public.academyos_refresh_teacher_allocations(school);
   exception when others then
     raise warning 'Teacher allocations for school % will retry (%)',school,sqlstate;
   end;
 end loop;
end;
$$;

create function public.academyos_teacher_allocations(
 p_workspace uuid,p_actor uuid,p_revision integer,p_action text,p_values jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 school public.academyos_workspaces;
 cfg jsonb;
 today date;
 who text;
 cls jsonb;
 first_day date;
 last_day date;
 cut date;
 target uuid;
 before_id bigint;
 added public.academyos_teacher_allocations;
 prior public.academyos_teacher_allocations;
 history jsonb;
 stale constant text:='Teaching assignments changed. Refresh the school before saving.';
begin
 if p_action is null or p_action not in ('read','save','end') or jsonb_typeof(p_values) is distinct from 'object' then
   raise exception using errcode='22023',message='Choose a valid assignment action.';
 end if;
 if p_action='read' then
   select * into school from public.academyos_workspaces where id=p_workspace and owner_id=p_actor for share;
 else
   select * into school from public.academyos_workspaces where id=p_workspace and owner_id=p_actor for no key update;
 end if;
 if not found then
   raise exception using errcode='42501',message='Only the School Admin may manage teacher allocations.';
 end if;
 cfg:=school.configuration;
 today:=public.academyos_transfer_today(cfg);
 who:=public.academyos_period_owner_name(cfg);
 if p_action<>'read' and p_revision is distinct from school.revision then
   raise exception using errcode='40001',message=stale;
 end if;

 if p_action='read' then
   if p_values-'before'<>'{}' or (p_values ? 'before' and
       (jsonb_typeof(p_values->'before')<>'number' or (p_values->>'before') !~ '^[1-9][0-9]{0,15}$')) then
     raise exception using errcode='22023',message='Choose a valid page of allocation history.';
   end if;
   before_id:=(p_values->>'before')::bigint;
 elsif p_action='end' then
   if p_values-array['id','effectiveOn']<>'{}' or coalesce(p_values->>'effectiveOn','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
     or jsonb_typeof(p_values->'id') is distinct from 'string' then
     raise exception using errcode='22023',message='Choose an assignment and the first day without access.';
   end if;
   cut:=(p_values->>'effectiveOn')::date;
   target:=(p_values->>'id')::uuid;
   select * into prior from public.academyos_teacher_allocations
   where workspace_id=p_workspace and id=target and cancelled_at is null and (ends_on is null or ends_on>=today);
   if not found then raise exception using errcode='40001',message=stale; end if;
   if cut<today or cut>prior.ends_on then
     raise exception using errcode='22023',message='Choose today or a future date no later than the current end date.';
   end if;
   perform public.academyos_close_allocation(prior,cut,cfg,p_actor,who,false);
 else
   if p_values-array['classId','teacherId','subject','periods','startsOn','endsOn','replaceId']<>'{}'
      or jsonb_typeof(p_values->'classId') is distinct from 'string'
      or jsonb_typeof(p_values->'teacherId') is distinct from 'string'
      or jsonb_typeof(p_values->'subject') is distinct from 'string'
      or length(p_values->>'classId') not between 1 and 64 or length(p_values->>'teacherId') not between 1 and 64
      or length(p_values->>'subject')>60 or coalesce(jsonb_typeof(p_values->'replaceId'),'null') not in ('string','null') then
     raise exception using errcode='22023',message='Choose a valid class, teacher and responsibility.';
   end if;
   if jsonb_typeof(p_values->'periods') is distinct from 'number' or (p_values->>'periods') !~ '^(100|[1-9]?[0-9])$' then
     raise exception using errcode='22023',message='Use a whole number from 0 to 100 for periods per week.';
   end if;
   if coalesce(p_values->>'startsOn','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      or (p_values->>'endsOn') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      or coalesce(cfg#>>'{academic,start}','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      or coalesce(cfg#>>'{academic,end}','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
     raise exception using errcode='22023',message='Set the school year and choose valid assignment dates.';
   end if;
   first_day:=(p_values->>'startsOn')::date;
   last_day:=coalesce(p_values->>'endsOn',cfg#>>'{academic,end}')::date;
   if first_day<today or first_day<(cfg#>>'{academic,start}')::date or last_day<first_day
      or last_day>(cfg#>>'{academic,end}')::date then
     raise exception using errcode='22023',message='Choose dates inside the academic year starting today or later.';
   end if;
   select c into cls from jsonb_array_elements(cfg->'classes') c where c->>'id'=p_values->>'classId';
   if not found then
     raise exception using errcode='22023',message='Choose an existing class in this school.';
   end if;
   if not exists(select 1 from public.academyos_allocation_teachers(cfg)
      where campus_id=cls->>'campusId' and teacher_id=p_values->>'teacherId') then
     raise exception using errcode='22023',message='Choose an active teacher assigned to this campus.';
   end if;
   if public.academyos_allocation_subject(cfg,cls,p_values->>'subject') is not true then
     raise exception using errcode='22023',message='Choose a subject offered for this grade.';
   end if;

   target:=(p_values->>'replaceId')::uuid;
   if target is not null then
     select * into prior from public.academyos_teacher_allocations
     where workspace_id=p_workspace and id=target and cancelled_at is null
       and class_id=p_values->>'classId' and subject=p_values->>'subject'
       and (starts_on is null or starts_on<=first_day) and (ends_on is null or ends_on>=first_day);
     if not found then raise exception using errcode='40001',message=stale; end if;
   end if;
   -- Multiple teachers may share a subject. Only the same teacher/subject
   -- pair, or any second class lead, conflicts for overlapping dates.
   if exists(
     select 1 from public.academyos_teacher_allocations a
     where a.workspace_id=p_workspace and a.class_id=p_values->>'classId' and a.cancelled_at is null
       and a.id is distinct from target and lower(a.subject)=lower(p_values->>'subject')
       and (a.subject='' or a.teacher_id=p_values->>'teacherId')
       and (a.ends_on is null or a.ends_on>=first_day) and (a.starts_on is null or a.starts_on<=last_day)
   ) then
     raise exception using errcode='40001',message=case when p_values->>'subject'='' then
       'This class already has a class teacher during those dates. Replace that assignment or choose other dates.'
       else 'This teacher already has this subject in this class during those dates.' end;
   end if;
   if target is not null then perform public.academyos_close_allocation(prior,first_day,cfg,p_actor,who,true); end if;
   insert into public.academyos_teacher_allocations(workspace_id,class_id,teacher_id,subject,periods,starts_on,ends_on)
   values(p_workspace,p_values->>'classId',p_values->>'teacherId',p_values->>'subject',
     (p_values->>'periods')::integer,first_day,last_day) returning * into added;
   perform public.academyos_record_allocation(cfg,p_actor,who,
     case when target is null then 'assigned' else 'replaced' end,added,prior);
 end if;

 if p_action<>'read' then
   -- Force projection in the BEFORE trigger. It replaces this due timestamp
   -- with the next school-local boundary and publishes the new revision.
   update public.academyos_workspaces set teacher_allocations_due_at=now(),configuration=configuration,
     revision=revision+1,updated_at=now() where id=p_workspace returning revision into school.revision;
 end if;
 with page as (
   select e.* from public.academyos_teacher_allocation_events e
   where e.workspace_id=p_workspace and (before_id is null or e.id<before_id) order by e.id desc limit 31
 ), numbered as (
   select *,row_number() over(order by id desc) n from page
 )
 select jsonb_build_object('events',coalesce(jsonb_agg(jsonb_build_object(
   'id',id,'action',action,'at',recorded_at,'actor',actor,'className',class_name,'teacherName',teacher_name,
   'allocation',allocation,'previous',previous,'previousTeacherName',previous_teacher_name)
   order by id desc) filter(where n<=30),'[]'),'hasMore',count(*)>30)
 into history from numbered;

 return history||jsonb_build_object('today',today,'revision',school.revision,'allocations',(
   select coalesce(jsonb_agg(public.academyos_allocation_snapshot(a) order by a.position),'[]')
   from public.academyos_teacher_allocations a
   where a.workspace_id=p_workspace and a.cancelled_at is null and (a.ends_on is null or a.ends_on>=today)
 ));
exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
 raise exception using errcode='22023',message='Choose a valid assignment and school dates.';
end;
$$;

revoke all on function public.academyos_allocation_snapshot(public.academyos_teacher_allocations),
 public.academyos_record_allocation(jsonb,uuid,text,text,public.academyos_teacher_allocations,public.academyos_teacher_allocations),
 public.academyos_allocation_pairs(jsonb),public.academyos_allocation_subject(jsonb,jsonb,text),
 public.academyos_allocation_teachers(jsonb),
 public.academyos_close_allocation(public.academyos_teacher_allocations,date,jsonb,uuid,text,boolean),
 public.academyos_import_allocations(uuid,jsonb,jsonb,uuid),public.academyos_initial_allocations(),
 public.academyos_project_teacher_allocations(),public.academyos_refresh_teacher_allocations(uuid),
 public.academyos_run_teacher_allocations(),public.academyos_teacher_allocations(uuid,uuid,integer,text,jsonb)
 from public,anon,authenticated,service_role;
grant execute on function public.academyos_teacher_allocations(uuid,uuid,integer,text,jsonb),
 public.academyos_refresh_teacher_allocations(uuid) to service_role;
select public.academyos_attach_change_feed('academyos_teacher_allocations');
notify pgrst,'reload schema';
commit;
