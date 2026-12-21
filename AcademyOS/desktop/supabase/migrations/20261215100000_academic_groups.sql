begin;

-- Memberships are independent of class placement. A house gets a row here only
-- when a manager configures its roster. Its name and status always come from Houses.
create table public.academyos_academic_groups (
 workspace_id uuid not null references public.academyos_workspaces(id) on delete cascade,
 id uuid not null,
 campus_id text not null check (length(campus_id) between 1 and 64),
 kind text not null check (kind in ('composite','elective','house')),
 house_id uuid generated always as (case when kind='house' then id end) stored,
 name text,
 subject text not null,
 capacity integer not null check (capacity between 1 and 5000),
 teacher_ids text[] not null check (cardinality(teacher_ids)<=5000),
 student_ids text[] not null check (cardinality(student_ids)<=capacity),
 archived boolean not null,
 revision integer not null check (revision>0),
 primary key(workspace_id,id),
 foreign key(workspace_id,campus_id,house_id) references public.academyos_houses(workspace_id,campus_id,id) on delete cascade,
 check (case when kind='house' then name is null and subject='' and not archived
   else name is not null and length(btrim(name)) between 1 and 100 and length(btrim(subject)) between 1 and 100 end)
);
create unique index academyos_group_name on public.academyos_academic_groups
 (workspace_id,campus_id,kind,lower(btrim(regexp_replace(name,'[[:space:]]+',' ','g')))) where not archived and kind<>'house';

create table public.academyos_academic_group_events (
 id bigint generated always as identity primary key,
 workspace_id uuid not null,
 group_id uuid not null,
 actor_id uuid,
 member_id text,
 actor_name text not null,
 recorded_at timestamptz not null default clock_timestamp(),
 action text not null check (action in ('create','update','archive','sync')),
 before_entry jsonb,
 after_entry jsonb not null,
 foreign key(workspace_id,group_id) references public.academyos_academic_groups(workspace_id,id) on delete cascade
);
create index academyos_group_history on public.academyos_academic_group_events(workspace_id,group_id,id desc);
alter table public.academyos_academic_groups enable row level security;
alter table public.academyos_academic_group_events enable row level security;
revoke all on public.academyos_academic_groups,public.academyos_academic_group_events from public,anon,authenticated,service_role;
revoke all on sequence public.academyos_academic_group_events_id_seq from public,anon,authenticated,service_role;
select public.academyos_attach_change_feed('academyos_academic_groups');

create view public.academyos_group_rosters with (security_invoker=true) as
 select workspace_id,id,campus_id,kind,name,subject,capacity,teacher_ids,student_ids,archived,revision
 from public.academyos_academic_groups where kind<>'house'
 union all
 select h.workspace_id,h.id,h.campus_id,'house',h.name,'',g.capacity,coalesce(g.teacher_ids,'{}'),
   coalesce(g.student_ids,'{}'),h.archived_at is not null,coalesce(g.revision,0)
 from public.academyos_houses h left join public.academyos_academic_groups g
   on g.workspace_id=h.workspace_id and g.id=h.id and g.kind='house';
revoke all on public.academyos_group_rosters from public,anon,authenticated,service_role;

-- Resolve class placement school-wide before filtering by campus. Neither a
-- campus list without a class nor an ambiguous placement counts as enrolment.
create function public.academyos_group_people(config jsonb,campus text)
returns jsonb language sql immutable set search_path='' as $$
 with site as (
   select c from jsonb_array_elements(config->'campuses') c where c->>'id'=campus
 ), teachers as (
   select m->>'id' id,m->>'name' name
   from jsonb_array_elements(config->'members') m cross join site
   where m->>'status'='Active' and (c->>'inChargeId'=m->>'id' or c->'staffIds' ? (m->>'id'))
     and (m->>'role'='Teacher' or exists(
       select 1 from jsonb_array_elements(config->'roleAssignments') a
       where a->>'memberId'=m->>'id' and a->'roles' ? 'Teacher'))
 ), placements as (
   select i.id,max(k->>'id') class_id,max(concat_ws(' ',nullif(btrim(k->>'grade'),''),
     nullif(btrim(k->>'section'),''),nullif(btrim(k->>'stream'),''))) class_name
   from jsonb_array_elements(config->'classes') k cross join lateral jsonb_array_elements_text(k->'studentIds') i(id)
   group by i.id having count(*)=1 and max(k->>'campusId')=campus
 ), students as (
   select p.id,s->>'name' name,p.class_id as "classId",p.class_name as "className"
   from placements p join jsonb_array_elements(config->'students') s on s->>'id'=p.id cross join site
   where nullif(btrim(s->>'admissionNo'),'') is not null and nullif(s->>'graduatedOn','') is null
 )
 select jsonb_build_object(
   'teachers',coalesce((select jsonb_object_agg(t.id,to_jsonb(t)) from teachers t),'{}'),
   'students',coalesce((select jsonb_object_agg(s.id,to_jsonb(s)) from students s),'{}'));
$$;

-- Keep each label in the same position as its immutable ID. Only labels are
-- returned by history, even after a pupil or teacher moves to another campus.
create function public.academyos_group_snapshot(g public.academyos_group_rosters,people jsonb)
returns jsonb language sql immutable set search_path='' as $$
 select case when g.id is not null then jsonb_build_object(
   'name',g.name,'subject',g.subject,'capacity',g.capacity,'archived',g.archived,
   'teacherIds',g.teacher_ids,'studentIds',g.student_ids,
   'teachers',array(select people#>>array['teachers',i,'name'] from unnest(g.teacher_ids) with ordinality t(i,n) order by n),
   'students',array(select (people#>>array['students',i,'name'])||' ('||(people#>>array['students',i,'className'])||')'
     from unnest(g.student_ids) with ordinality t(i,n) order by n)) end;
$$;

-- Compare the private identities, never the labels. Names may coincide and a
-- continuing house member's class label can change during a rollover.
create function public.academyos_group_difference(snapshot jsonb,other_snapshot jsonb)
returns jsonb language sql immutable set search_path='' as $$
 select jsonb_build_object(
   'teachers',array(
     select snapshot->'teachers'->>(t.n::int-1)
     from jsonb_array_elements_text(snapshot->'teacherIds') with ordinality t(id,n)
     where not exists (select 1 from jsonb_array_elements_text(other_snapshot->'teacherIds') p(id) where p.id=t.id)
     order by t.n),
   'students',array(
     select snapshot->'students'->>(s.n::int-1)
     from jsonb_array_elements_text(snapshot->'studentIds') with ordinality s(id,n)
     where not exists (select 1 from jsonb_array_elements_text(other_snapshot->'studentIds') p(id) where p.id=s.id)
     order by s.n));
$$;

-- All callers hold the workspace lock or the affected house row lock. Initial
-- assignments use INSERT so a stale revision zero cannot replace a roster.
create function public.academyos_store_group(
 g public.academyos_group_rosters,prior jsonb,people jsonb,actor uuid,member text,who text,operation text
) returns void language plpgsql set search_path='' as $$
begin
 if g.revision=0 then
   insert into public.academyos_academic_groups(workspace_id,id,campus_id,kind,name,subject,capacity,
     teacher_ids,student_ids,archived,revision)
   values(g.workspace_id,g.id,g.campus_id,g.kind,case when g.kind<>'house' then g.name end,g.subject,g.capacity,
     g.teacher_ids,g.student_ids,g.kind<>'house' and g.archived,1);
 else
   update public.academyos_academic_groups set name=case when g.kind<>'house' then g.name end,
     subject=g.subject,capacity=g.capacity,teacher_ids=g.teacher_ids,student_ids=g.student_ids,
     archived=g.kind<>'house' and g.archived,revision=revision+1
   where workspace_id=g.workspace_id and id=g.id and revision=g.revision;
   if not found then raise exception using errcode='40001',message='This group changed. Reload it before saving.'; end if;
 end if;
 insert into public.academyos_academic_group_events(workspace_id,group_id,actor_id,member_id,
   actor_name,action,before_entry,after_entry)
 values(g.workspace_id,g.id,actor,member,who,operation,prior,public.academyos_group_snapshot(g,people));
end;
$$;

create function public.academyos_academic_groups(
 p_workspace uuid,p_revision integer,p_actor uuid,p_member text,p_action text,p_values jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 school public.academyos_workspaces;
 config jsonb;
 who text;
 campuses jsonb;
 site text:=p_values->>'campusId';
 people jsonb;
 target uuid;
 g public.academyos_group_rosters;
 prior public.academyos_group_rosters;
 expected integer;
 cursor_id bigint;
 ids jsonb;
begin
 if p_action is null or p_action not in ('read','history','create','update','archive')
    or jsonb_typeof(p_values) is distinct from 'object' then
   raise exception using errcode='22023',message='Choose a valid group action.';
 end if;
 -- Use the same lock order as the house ledger and register. In particular,
 -- checking overlapping rosters on two different groups must be atomic.
 if p_action in ('read','history') then
   select * into school from public.academyos_workspaces where id=p_workspace for share;
 else
   select * into school from public.academyos_workspaces where id=p_workspace for no key update;
 end if;
 if not found or school.revision is distinct from p_revision then
   raise exception using errcode='40001',message='School records changed. Reload the group register.';
 end if;
 config:=school.configuration;
 if p_member is null then
   if school.owner_id is distinct from p_actor then
     raise exception using errcode='42501',message='School Admin access is required.';
   end if;
   who:=public.academyos_period_owner_name(config);
 else
   select coalesce(nullif(btrim(m->>'name'),''),m->>'role') into who
   from jsonb_array_elements(config->'members') m
   join public.academyos_invitations i on i.workspace_id=p_workspace and i.member_id=m->>'id'
     and i.user_id=p_actor and i.email=lower(m->>'email') and i.status='accepted'
   where m->>'id'=p_member and m->>'status'='Active' and m->>'role' in ('Principal','Front office')
   for share of i;
   if not found then
     raise exception using errcode='42501',message='An active Principal or Front Office assignment is required.';
   end if;
 end if;

 select coalesce(jsonb_agg(jsonb_build_object('id',c->>'id','name',c->>'name') order by n),'[]')
 into campuses from jsonb_array_elements(config->'campuses') with ordinality t(c,n)
 where p_member is null or c->>'inChargeId'=p_member or c->'staffIds' ? p_member;
 if p_member is not null and campuses='[]' then
   raise exception using errcode='42501',message='A campus assignment is required.';
 end if;
 if p_action='read' and not (p_values ? 'campusId') then
   site:=campuses->0->>'id';
 elsif jsonb_typeof(p_values->'campusId') is distinct from 'string' or length(site) not between 1 and 64
   or site<>btrim(site) or site ~ '[[:cntrl:]]' then
   raise exception using errcode='22023',message='Choose a campus.';
 elsif not exists(select 1 from jsonb_array_elements(campuses) c where c->>'id'=site) then
   raise exception using errcode='42501',message='Choose a campus assigned to you.';
 end if;

 if p_action='read' then
   people:=public.academyos_group_people(config,site);
   return jsonb_build_object('campuses',campuses,'campusId',site,'timezone',coalesce(config#>>'{school,timezone}','UTC'),
     'subjects',coalesce(config#>'{academic,subjects}','[]'),
     'teachers',coalesce((select jsonb_agg(value order by lower(value->>'name'),key) from jsonb_each(people->'teachers')),'[]'),
     'students',coalesce((select jsonb_agg(value order by value->>'className',lower(value->>'name'),key)
       from jsonb_each(people->'students')),'[]'),
     'groups',coalesce((select jsonb_agg(jsonb_build_object(
       'id',r.id,'kind',r.kind,'name',r.name,'subject',r.subject,'capacity',r.capacity,'revision',r.revision,
       'teacherIds',r.teacher_ids,'studentIds',r.student_ids,'archived',r.archived)
       order by r.archived,lower(r.name),r.id) from public.academyos_group_rosters r
       where r.workspace_id=p_workspace and r.campus_id=site),'[]'));
 end if;

 if coalesce(p_values->>'id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
   raise exception using errcode='22023',message='Choose a valid group.';
 end if;
 target:=(p_values->>'id')::uuid;
 if p_action='update' and p_values->>'kind'='house' then
   perform 1 from public.academyos_houses where workspace_id=p_workspace and campus_id=site and id=target for update;
 end if;
 select * into g from public.academyos_group_rosters r where r.workspace_id=p_workspace and r.campus_id=site and r.id=target;
 if p_action<>'create' and not found then
   raise exception using errcode='42501',message='Choose a group at this campus.';
 end if;
 if p_action='history' then
   if p_values ? 'before' then
     if jsonb_typeof(p_values->'before')<>'number' or p_values->>'before' !~ '^[1-9][0-9]{0,15}$' then
       raise exception using errcode='22023',message='Choose a valid history page.';
     end if;
     cursor_id:=(p_values->>'before')::bigint;
     if cursor_id>9007199254740991 then
       raise exception using errcode='22023',message='Choose a valid history page.';
     end if;
   end if;
   return (
     with page as (
       select e.*,row_number() over(order by e.id desc) n from public.academyos_academic_group_events e
       where e.workspace_id=p_workspace and e.group_id=target and (cursor_id is null or e.id<cursor_id)
       order by e.id desc limit 26
     )
     select jsonb_build_object('events',coalesce(jsonb_agg(jsonb_build_object(
       'id',id,'actor',actor_name,'recordedAt',recorded_at,'action',action,
       'added',public.academyos_group_difference(after_entry,before_entry),
       'removed',public.academyos_group_difference(before_entry,after_entry),
       'before',before_entry-'teacherIds'-'studentIds','after',after_entry-'teacherIds'-'studentIds'
     ) order by id desc) filter(where n<=25),'[]'),
     'next',case when count(*)>25 then min(id) filter(where n<=25) end) from page
   );
 end if;

 if coalesce(p_values->>'kind','') not in ('composite','elective','house')
   or (p_values->>'kind'='house' and p_action<>'update')
   or jsonb_typeof(p_values->'revision') is distinct from 'number'
   or p_values->>'revision' !~ '^(0|[1-9][0-9]{0,9})$' then
   raise exception using errcode='22023',message='Check the group type and revision.';
 end if;
 if (p_values->>'revision')::bigint>=2147483647 then
   raise exception using errcode='22023',message='Check the group revision.';
 end if;
 expected:=(p_values->>'revision')::integer;
 people:=public.academyos_group_people(config,site);
 if p_action='create' then
   if expected<>0 then raise exception using errcode='22023',message='Start a new group at revision zero.'; end if;
   if exists(select 1 from public.academyos_group_rosters r where r.workspace_id=p_workspace and r.id=target) then
     raise exception using errcode='23505',message='This group already exists.';
   end if;
   g.workspace_id:=p_workspace;
   g.id:=target;
   g.campus_id:=site;
   g.kind:=p_values->>'kind';
   g.revision:=0;
   g.archived:=false;
 else
   if g.archived or g.revision<>expected or g.kind<>p_values->>'kind' then
     raise exception using errcode='40001',message='This group changed. Reload it before saving.';
   end if;
   prior:=g;
 end if;
 if p_action='archive' then
   g.archived:=true;
   g.teacher_ids:='{}';
   g.student_ids:='{}';
 else
   if jsonb_typeof(p_values->'name') is distinct from 'string' or length(btrim(p_values->>'name')) not between 1 and 100
      or p_values->>'name' ~ '[[:cntrl:]]' or jsonb_typeof(p_values->'subject') is distinct from 'string' then
     raise exception using errcode='22023',message='Choose a subject and enter a group name of up to 100 characters.';
   end if;
   if g.kind='house' then
     if g.name<>p_values->>'name' or p_values->>'subject'<>'' then
       raise exception using errcode='22023',message='Keep the existing house name and leave the subject blank.';
     end if;
   else
     g.name:=btrim(p_values->>'name');
     g.subject:=p_values->>'subject';
     if length(g.subject) not between 1 and 100 or btrim(g.subject)='' or g.subject ~ '[[:cntrl:]]'
        or not coalesce((config#>'{academic,subjects}') ? g.subject,false) then
       raise exception using errcode='22023',message='Choose a subject offered by this school.';
     end if;
   end if;
   if jsonb_typeof(p_values->'capacity') is distinct from 'number' or p_values->>'capacity' !~ '^[1-9][0-9]{0,3}$'
      or (p_values->>'capacity')::integer>5000 then
     raise exception using errcode='22023',message='Enter a capacity between 1 and 5,000.';
   end if;
   g.capacity:=(p_values->>'capacity')::integer;
   foreach ids in array array[p_values->'teacherIds',p_values->'studentIds'] loop
     if jsonb_typeof(ids) is distinct from 'array' or jsonb_array_length(ids)>5000 or exists(
       select 1 from jsonb_array_elements(ids) i where jsonb_typeof(i)<>'string' or length(i#>>'{}') not between 1 and 64
         or i#>>'{}'<>btrim(i#>>'{}') or i#>>'{}' ~ '[[:cntrl:]]'
     ) or (select count(distinct i) from jsonb_array_elements_text(ids) i)<>jsonb_array_length(ids) then
       raise exception using errcode='22023',message='Choose each teacher and student only once.';
     end if;
   end loop;
   g.teacher_ids:=array(select i from jsonb_array_elements_text(p_values->'teacherIds') i order by i);
   g.student_ids:=array(select i from jsonb_array_elements_text(p_values->'studentIds') i order by i);
   if cardinality(g.student_ids)>g.capacity then
     raise exception using errcode='22023',message='The student roster exceeds the group capacity.';
   end if;
   if not (people->'teachers' ?& g.teacher_ids) or not (people->'students' ?& g.student_ids) then
     raise exception using errcode='22023',message='Choose active teachers and students enrolled in classes at this campus.';
   end if;
   if g.kind in ('elective','house') and exists(
     select 1 from public.academyos_academic_groups r
     where r.workspace_id=p_workspace and r.id<>target and r.kind=g.kind and not r.archived
       and lower(btrim(regexp_replace(r.subject,'[[:space:]]+',' ','g')))=lower(btrim(regexp_replace(g.subject,'[[:space:]]+',' ','g')))
       and r.student_ids && g.student_ids
   ) then
     raise exception using errcode='40001',message=case when g.kind='house'
       then 'A selected student already belongs to another house.'
       else 'A selected student already takes this subject in another elective group.' end;
   end if;
   if prior is not distinct from g then return jsonb_build_object('saved',true); end if;
 end if;
 perform public.academyos_store_group(g,public.academyos_group_snapshot(prior,people),people,p_actor,p_member,who,p_action);
 return jsonb_build_object('saved',true);
end;
$$;

-- Roster changes must not block transfers, graduations, removals, or a role
-- change. Drop only lost eligibility. A reviewed rollover retires teaching
-- groups but keeps house membership for students who remain on the campus.
create function public.academyos_sync_group_members()
returns trigger language plpgsql security definer set search_path='' as $$
declare
 g public.academyos_group_rosters;
 prior public.academyos_group_rosters;
 site text;
 was jsonb;
 people jsonb;
 actor uuid;
 member text;
 who text;
 rollover boolean;
begin
 if not exists(select 1 from public.academyos_academic_groups where workspace_id=new.id and not archived) then
   return new;
 end if;
 select e.actor_id,e.member_id,e.actor_name into actor,member,who
 from public.academyos_student_rollovers b
 join public.academyos_student_rollover_events e on e.workspace_id=b.workspace_id and e.batch_id=b.id
 where b.workspace_id=new.id and b.applied_revision=new.revision and b.status='applied'
   and e.action='apply' and e.student_id is null and new.revision=old.revision+1;
 rollover:=found;
 if not rollover then
   select t.requested_by,t.member_id,t.requested_name into actor,member,who
   from public.academyos_student_transfers t
   where t.workspace_id=new.id and t.applied_revision=new.revision and new.revision=old.revision+1;
 end if;
 for g in select * from public.academyos_group_rosters
   where workspace_id=new.id and revision>0 and not archived order by campus_id,id
 loop
   if site is distinct from g.campus_id then
     site:=g.campus_id;
     was:=null;
     people:=public.academyos_group_people(new.configuration,site);
   end if;
   prior:=g;
   if g.kind<>'house' and (rollover or not coalesce((new.configuration#>'{academic,subjects}') ? g.subject,false)
     or not exists(select 1 from jsonb_array_elements(new.configuration->'campuses') c where c->>'id'=site)) then
     g.archived:=true;
     g.teacher_ids:='{}';
     g.student_ids:='{}';
   else
     g.teacher_ids:=array(select i from unnest(g.teacher_ids) i where people#>array['teachers',i] is not null);
     g.student_ids:=array(select i from unnest(g.student_ids) i where people#>array['students',i] is not null);
   end if;
   if prior is distinct from g then
     if was is null then was:=public.academyos_group_people(old.configuration,site); end if;
     perform public.academyos_store_group(g,public.academyos_group_snapshot(prior,was),people,
       actor,member,coalesce(who,'School register'),'sync');
   end if;
 end loop;
 return new;
end;
$$;
create trigger academyos_sync_group_members after update of configuration on public.academyos_workspaces
for each row when (
 old.configuration->'classes' is distinct from new.configuration->'classes'
 or old.configuration->'students' is distinct from new.configuration->'students'
 or old.configuration->'campuses' is distinct from new.configuration->'campuses'
 or old.configuration->'members' is distinct from new.configuration->'members'
 or old.configuration->'roleAssignments' is distinct from new.configuration->'roleAssignments'
 or old.configuration#>'{academic,subjects}' is distinct from new.configuration#>'{academic,subjects}'
 or old.configuration#>'{academic,start}' is distinct from new.configuration#>'{academic,start}')
execute function public.academyos_sync_group_members();

-- Archiving in Houses releases seats immediately. Restoring never reinstates
-- former assignments, which could conflict with a later house selection.
create function public.academyos_sync_house_group()
returns trigger language plpgsql security definer set search_path='' as $$
declare
 g public.academyos_group_rosters;
 prior jsonb;
 config jsonb;
 people jsonb;
begin
 if tg_op='INSERT' then
   if exists(select 1 from public.academyos_academic_groups where workspace_id=new.workspace_id and id=new.id) then
     raise exception using errcode='23505',message='This group ID is already in use.';
   end if;
   return new;
 end if;
 select * into g from public.academyos_group_rosters
 where workspace_id=new.workspace_id and id=new.id and kind='house' and revision>0;
 if not found then return new; end if;
 select configuration into config from public.academyos_workspaces where id=new.workspace_id;
 people:=public.academyos_group_people(config,new.campus_id);
 g.name:=old.name;
 g.archived:=old.archived_at is not null;
 prior:=public.academyos_group_snapshot(g,people);
 g.name:=new.name;
 g.archived:=new.archived_at is not null;
 if g.archived then
   g.teacher_ids:='{}';
   g.student_ids:='{}';
 end if;
 perform public.academyos_store_group(g,prior,people,new.updated_by,null,
   public.academyos_period_owner_name(config),'sync');
 return new;
end;
$$;
create trigger academyos_reserve_house_group after insert on public.academyos_houses
 for each row execute function public.academyos_sync_house_group();
create trigger academyos_sync_house_group after update of name,archived_at on public.academyos_houses
 for each row when (old.name is distinct from new.name or old.archived_at is distinct from new.archived_at)
 execute function public.academyos_sync_house_group();

revoke all on function public.academyos_group_people(jsonb,text),
 public.academyos_group_snapshot(public.academyos_group_rosters,jsonb),
 public.academyos_group_difference(jsonb,jsonb),
 public.academyos_store_group(public.academyos_group_rosters,jsonb,jsonb,uuid,text,text,text),
 public.academyos_sync_group_members(),public.academyos_sync_house_group(),
 public.academyos_academic_groups(uuid,integer,uuid,text,text,jsonb)
 from public,anon,authenticated,service_role;
grant execute on function public.academyos_academic_groups(uuid,integer,uuid,text,text,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
