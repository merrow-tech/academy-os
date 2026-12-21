begin;

-- Each action appends a complete snapshot. The latest revision is the only
-- possible pending profile. The highest approval stays active during edits,
-- review, returns, restores and discards. Setup and its revision are untouched.
create table public.academyos_board_profiles (
 workspace_id uuid not null references public.academyos_workspaces(id) on delete cascade,
 revision integer not null check (revision>0),
 workspace_revision integer not null,
 action text not null check (action in ('save','submit','return','discard','approve','restore')),
 status text generated always as (case action when 'save' then 'draft' when 'restore' then 'draft'
   when 'submit' then 'submitted' when 'return' then 'returned' end) stored,
 actor_id uuid not null,
 member_id text,
 actor_name text not null,
 recorded_at timestamptz not null default clock_timestamp(),
 profile jsonb not null,
 version integer,
 restored_from integer,
 reason text,
 primary key(workspace_id,revision),
 unique(workspace_id,version),
 foreign key(workspace_id,restored_from) references public.academyos_board_profiles(workspace_id,version),
 check (case when action='approve' then version is not null and version>0 else version is null end),
 check (action<>'restore' or restored_from is not null),
 check (case when action='return' then reason is not null and length(reason) between 1 and 500 else reason is null end),
 check ((action in ('approve','return'))=(member_id is not null))
);
alter table public.academyos_board_profiles enable row level security;
revoke all on public.academyos_board_profiles from public,anon,authenticated,service_role;
select public.academyos_attach_change_feed('academyos_board_profiles');

-- Only the immediately preceding submission can be approved. Both names
-- come from the recorded actions, even after staff are renamed or leave.
create view public.academyos_board_versions with (security_invoker=true) as
 select a.workspace_id,a.version,jsonb_build_object(
   'version',a.version,'profile',a.profile,'approvedAt',a.recorded_at,'approvedBy',a.actor_name,
   'submittedAt',s.recorded_at,'submittedBy',s.actor_name,'restoredFrom',a.restored_from) entry
 from public.academyos_board_profiles a join public.academyos_board_profiles s
   on s.workspace_id=a.workspace_id and s.revision=a.revision-1 and s.action='submit'
 where a.version is not null;
revoke all on public.academyos_board_versions from public,anon,authenticated,service_role;

create function public.academyos_board_integer(val jsonb,lo integer,hi integer)
returns integer language plpgsql immutable set search_path='' as $$
declare
 n numeric:=case when jsonb_typeof(val)='number' then val::numeric end;
begin
 if n is null or n not between lo and hi or n<>trunc(n) then
   raise exception using errcode='22023',message='Check the whole numbers and limits for this board profile.';
 end if;
 return n::integer;
end;
$$;

create function public.academyos_board_text(val jsonb,lo integer,hi integer,multiline boolean)
returns text language plpgsql immutable set search_path='' as $$
declare
 value text:=val#>>'{}';
begin
 if multiline then
   value:=replace(replace(value,E'\r\n',E'\n'),E'\r',E'\n');
 else
   value:=regexp_replace(value,' {2,}',' ','g');
 end if;
 if jsonb_typeof(val) is distinct from 'string' or
   (case when multiline then replace(value,E'\n','') else value end) collate "C" ~ '[[:cntrl:]]' then
   raise exception using errcode='22023',message='Check the text in this board profile.';
 end if;
 -- Match the editor's trim, including non-breaking spaces and line endings.
 value:=btrim(value,U&'\000A\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF');
 if length(value) not between lo and hi then
   raise exception using errcode='22023',message='Check the length of the board name, template names, notes or return reason.';
 end if;
 return value;
end;
$$;

create function public.academyos_validate_board_profile(profile jsonb)
returns jsonb language plpgsql immutable set search_path='' as $$
declare
 state_name text;
 notes text;
 item jsonb;
 label text;
 names text[]:='{}';
 templates jsonb:='[]';
begin
 if jsonb_typeof(profile) is distinct from 'object' or coalesce(profile->>'board','') not in ('CBSE','CISCE','State')
    or profile-array['board','stateBoard','passPercent','attendancePercent','languages','notes','templates']<>'{}' then
   raise exception using errcode='22023',message='Choose a valid board and profile.';
 end if;
 if profile->>'board'='State' then
   state_name:=public.academyos_board_text(profile->'stateBoard',2,100,false);
 elsif profile->>'stateBoard' is distinct from '' then
   raise exception using errcode='22023',message='Leave the state board name blank for this board.';
 else
   state_name:='';
 end if;
 notes:=public.academyos_board_text(profile->'notes',0,1000,true);
 perform public.academyos_board_integer(profile->'passPercent',0,100),
   public.academyos_board_integer(profile->'attendancePercent',0,100),
   public.academyos_board_integer(profile->'languages',0,5);
 if jsonb_typeof(profile->'templates') is distinct from 'array' or jsonb_array_length(profile->'templates') not between 1 and 12 then
   raise exception using errcode='22023',message='Use 1 to 12 assessment templates.';
 end if;
 for item in select * from jsonb_array_elements(profile->'templates') loop
   if jsonb_typeof(item)<>'object' or item-array['name','maxMarks','theory','practical','internal']<>'{}' then
     raise exception using errcode='22023',message='Check each assessment template.';
   end if;
   label:=public.academyos_board_text(item->'name',1,60,false);
   if lower(label)=any(names) then
     raise exception using errcode='22023',message='Use a different name for each assessment template.';
   end if;
   names:=array_append(names,lower(label));
   perform public.academyos_board_integer(item->'maxMarks',1,1000);
   if public.academyos_board_integer(item->'theory',0,100)
      +public.academyos_board_integer(item->'practical',0,100)
      +public.academyos_board_integer(item->'internal',0,100)<>100 then
     raise exception using errcode='22023',message='Assessment percentages must add up to 100.';
   end if;
   templates:=templates||(item||jsonb_build_object('name',label));
 end loop;
 return profile||jsonb_build_object('stateBoard',state_name,'notes',notes,'templates',templates);
end;
$$;

create function public.academyos_board_profiles(
 p_workspace uuid,p_revision integer,p_actor uuid,p_member text,p_action text,p_values jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 school public.academyos_workspaces;
 who text;
 head public.academyos_board_profiles;
 active jsonb;
 prior_version integer;
 next_version integer;
 source_version integer;
 snapshot jsonb;
 explanation text;
 changed constant text:='This board profile changed. Reload it before continuing.';
begin
 if p_action is null or p_action not in ('read','history','save','submit','discard','restore','approve','return')
    or jsonb_typeof(p_values) is distinct from 'object' then
   raise exception using errcode='22023',message='Choose a valid board profile action.';
 end if;
 -- Serialize the first save as well as all later actions. Lock staff access
 -- until the action commits so a reassignment cannot bypass these checks.
 if p_action in ('read','history') then
   select * into school from public.academyos_workspaces where id=p_workspace for share;
 else
   select * into school from public.academyos_workspaces where id=p_workspace for no key update;
 end if;
 if not found or p_actor is null then
   raise exception using errcode='42501',message='School access is required.';
 end if;
 if p_member is null then
   if school.owner_id<>p_actor or p_action in ('approve','return') then
     raise exception using errcode='42501',message='Only the School Admin can prepare profiles. A separate Director must review them.';
   end if;
   who:=public.academyos_period_owner_name(school.configuration);
 else
   select coalesce(nullif(btrim(m->>'name'),''),'Director') into who
   from jsonb_array_elements(school.configuration->'members') m
   join public.academyos_invitations i on i.workspace_id=p_workspace and i.member_id=m->>'id'
     and i.user_id=p_actor and i.status='accepted' and i.email=lower(m->>'email')
   where m->>'id'=p_member and m->>'status'='Active' and (m->>'role'='Director' or (
     select jsonb_typeof(a->'roles')='array' and a->'roles' ? 'Director'
     from jsonb_array_elements(school.configuration->'roleAssignments') with ordinality t(a,n)
     where a->>'memberId'=p_member and a->>'userId'=p_actor::text order by n limit 1))
   for share of i;
   if not found or p_actor=school.owner_id or p_action not in ('read','history','approve','return') then
     raise exception using errcode='42501',message='A separate, active Director account is required for review.';
   end if;
 end if;
 if school.revision is distinct from p_revision then
   raise exception using errcode='40001',message='School records changed. Reload the board profile.';
 end if;
 if p_values-(case p_action when 'read' then array[]::text[] when 'history' then array['before']
     when 'save' then array['revision','profile'] when 'restore' then array['revision','version']
     when 'return' then array['revision','reason'] else array['revision'] end)<>'{}' then
   raise exception using errcode='22023',message='Check the fields for this action.';
 end if;
 if p_action='history' then
   if p_values ? 'before' then
     prior_version:=public.academyos_board_integer(p_values->'before',1,2147483647);
   end if;
   return (
     with page as (
       select v.version,v.entry,row_number() over(order by v.version desc) n from public.academyos_board_versions v
       where v.workspace_id=p_workspace and (prior_version is null or v.version<prior_version)
       order by v.version desc limit 11
     )
     select jsonb_build_object('versions',coalesce(jsonb_agg(entry order by version desc) filter(where n<=10),'[]'),
       'hasMore',count(*)>10) from page
   );
 end if;

 select * into head from public.academyos_board_profiles where workspace_id=p_workspace order by revision desc limit 1;
 select entry into active from public.academyos_board_versions where workspace_id=p_workspace order by version desc limit 1;
 if p_action<>'read' then
   if public.academyos_board_integer(p_values->'revision',0,2147483646)<>coalesce(head.revision,0) then
     raise exception using errcode='40001',message=changed;
   end if;
   snapshot:=head.profile;
   if head.status is not null then source_version:=head.restored_from; end if;
   if p_action='save' then
     if head.status='submitted' then raise exception using errcode='40001',message=changed; end if;
     snapshot:=public.academyos_validate_board_profile(p_values->'profile');
   elsif p_action='restore' then
     if head.status is not null then
       raise exception using errcode='40001',message='Finish or discard the pending profile before restoring a version.';
     end if;
     source_version:=public.academyos_board_integer(p_values->'version',1,2147483647);
     select profile into snapshot from public.academyos_board_profiles
       where workspace_id=p_workspace and version=source_version and version<(active->>'version')::integer;
     if not found then raise exception using errcode='22023',message='Choose an earlier approved version.'; end if;
   elsif p_action in ('submit','discard') then
     if head.status is null or head.status='submitted' or (p_action='submit' and head.status='returned') then
       raise exception using errcode='40001',message='Save an editable draft before continuing.';
     end if;
   else
     if head.status is distinct from 'submitted' then raise exception using errcode='40001',message=changed; end if;
     if head.actor_id=p_actor then
       raise exception using errcode='42501',message='The submitter cannot review this profile.';
     end if;
     if p_action='return' then
       explanation:=public.academyos_board_text(p_values->'reason',1,500,true);
     else
       next_version:=coalesce((active->>'version')::integer,0)+1;
     end if;
   end if;
   insert into public.academyos_board_profiles(workspace_id,revision,workspace_revision,action,
     actor_id,member_id,actor_name,profile,version,restored_from,reason)
   values(p_workspace,coalesce(head.revision,0)+1,p_revision,p_action,p_actor,p_member,who,
     snapshot,next_version,source_version,explanation) returning * into head;
   if p_action='approve' then
     select entry into active from public.academyos_board_versions where workspace_id=p_workspace and version=next_version;
   end if;
 end if;

 return jsonb_build_object(
   'revision',coalesce(head.revision,0),'active',active,
   'pending',case when head.status is not null and (p_member is null or head.status='submitted') then
     jsonb_build_object('profile',head.profile,'status',head.status,'updatedAt',head.recorded_at,
       'updatedBy',head.actor_name,'restoredFrom',head.restored_from,'reason',head.reason) end,
   'events',(select coalesce(jsonb_agg(jsonb_build_object('action',e.action,'at',e.recorded_at,'actor',e.actor_name,
     'version',case when e.action='restore' then e.restored_from else e.version end,'reason',e.reason)
     order by e.revision desc),'[]') from (
       select * from public.academyos_board_profiles where workspace_id=p_workspace
         and (p_member is null or action in ('submit','approve','return')) order by revision desc limit 10
     ) e));
end;
$$;

revoke all on function public.academyos_board_integer(jsonb,integer,integer),
 public.academyos_board_text(jsonb,integer,integer,boolean),public.academyos_validate_board_profile(jsonb),
 public.academyos_board_profiles(uuid,integer,uuid,text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.academyos_board_profiles(uuid,integer,uuid,text,text,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
