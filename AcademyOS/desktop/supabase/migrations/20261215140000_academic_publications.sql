begin;

-- A private, append-only, school-local revision stream. Store only calendar
-- fields and the campus IDs required by the existing calendar validator.
create table public.academyos_academic_publications (
 id uuid primary key default gen_random_uuid(),
 workspace_id uuid not null references public.academyos_workspaces(id) on delete cascade,
 version integer not null check (version>0),
 workspace_revision integer not null,
 change_xid xid8 not null default pg_current_xact_id(),
 action text not null check(action in ('saved','submitted','returned','approved','published','discarded','activated')),
 status text generated always as (case action when 'saved' then 'draft' when 'returned' then 'draft'
   when 'submitted' then 'submitted' when 'approved' then 'approved' end) stored,
 actor_id uuid,
 member_id text,
 actor_name text not null,
 recorded_at timestamptz not null default clock_timestamp(),
 comment text check (length(comment) between 1 and 500),
 configuration jsonb not null,
 source_calendar jsonb not null,
 base_calendar jsonb not null,
 next_year boolean not null,
 unique(workspace_id,version),
 check ((action in ('approved','returned'))=(member_id is not null)),
 check (action<>'returned' or comment is not null)
);
create index academyos_next_year_publications on public.academyos_academic_publications(workspace_id,version desc)
 where action='published' and next_year;
alter table public.academyos_academic_publications enable row level security;
revoke all on public.academyos_academic_publications from public,anon,authenticated,service_role;

-- A draft uses exactly the same calendar date, period, campus and overlap
-- checks as a workspace. Lock changes remain exclusive to the lock RPC.
create trigger academyos_check_publication_calendar before insert on public.academyos_academic_publications
 for each row when (new.action='saved') execute function public.academyos_guard_academic_periods();

create function public.academyos_calendar_fields(a jsonb)
returns jsonb language sql immutable set search_path='' as $$
 select jsonb_build_object('name',coalesce(a->>'name',''),'start',coalesce(a->>'start',''),
  'end',coalesce(a->>'end',''),'week',coalesce(a->'week','[]'),'holidays',coalesce(a->'holidays','[]'),
  'terms',coalesce(a->'terms','[]'),'assessmentPeriods',coalesce(a->'assessmentPeriods','[]'),
  'campusExceptions',coalesce(a->'campusExceptions','[]'));
$$;

create function public.academyos_future_calendar(school uuid,year_end text)
returns jsonb language sql stable set search_path='' as $$
 select case when configuration#>>'{academic,start}'>year_end then configuration->'academic' end
 from public.academyos_academic_publications
 where workspace_id=school and action='published' and next_year order by version desc limit 1;
$$;

-- Use the existing audited register and its campus checks. The planner needs
-- the exact published dates, never a draft, review comment or campus list.
alter function public.academyos_student_rollover(uuid,integer,uuid,text,text,jsonb)
 rename to academyos_student_rollover_register;
revoke all on function public.academyos_student_rollover_register(uuid,integer,uuid,text,text,jsonb)
 from public,anon,authenticated,service_role;
create function public.academyos_student_rollover(
 p_workspace uuid,p_revision integer,p_actor uuid,p_member text,p_action text,p_payload jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 result jsonb;
 upcoming jsonb;
begin
 result:=public.academyos_student_rollover_register(p_workspace,p_revision,p_actor,p_member,p_action,p_payload);
 if p_action='read' then
   upcoming:=public.academyos_future_calendar(p_workspace,result#>>'{academic,end}');
   result:=result||jsonb_build_object('publishedYear',case when upcoming is not null then
     jsonb_build_object('name',upcoming->'name','start',upcoming->'start','end',upcoming->'end') end);
 end if;
 return result;
end;
$$;
revoke all on function public.academyos_student_rollover(uuid,integer,uuid,text,text,jsonb)
 from public,anon,authenticated,service_role;
grant execute on function public.academyos_student_rollover(uuid,integer,uuid,text,text,jsonb) to service_role;

-- Only the original admin and a different, verified Academics account may
-- take part. Recheck the reviewer on publish, including invitation revocation.
create function public.academyos_calendar_reviewer(school public.academyos_workspaces,actor uuid,member text)
returns text language plpgsql set search_path='' as $$
declare label text;
begin
 select coalesce(nullif(btrim(m->>'name'),''),'Academic coordinator') into label
 from jsonb_array_elements(school.configuration->'members') m
 join public.academyos_invitations i on i.workspace_id=school.id and i.member_id=m->>'id'
   and i.user_id=actor and i.status='accepted' and i.email=lower(m->>'email')
 where m->>'id'=member and m->>'status'='Active' and m->>'role'='Academics'
   and actor<>school.owner_id
 for share of i;
 if not found then
  raise exception using errcode='42501',message='A separate, active academic coordinator is required for review.';
 end if;
 return label;
end;
$$;

-- No caller can smuggle changes to subjects, grades, locks or other workspace
-- data in a draft. The academic-period guard checks individual date ranges.
create function public.academyos_check_calendar_fields(a jsonb,live jsonb,future jsonb,school uuid,is_future boolean)
returns void language plpgsql set search_path='' as $$
declare key text; item jsonb; allowed text[];
begin
 if a is distinct from public.academyos_calendar_fields(a)
    or length(a->>'name') not between 1 and 40 or a->>'name'<>btrim(a->>'name') or a->>'name' ~ '[[:cntrl:]]'
    or a->>'start' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or a->>'end' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or (a->>'start')::date<date '1900-01-01' or (a->>'end')::date>date '2100-12-31' or a->>'end'<=a->>'start' then
   raise exception using errcode='22023',message='Enter a calendar name and valid academic dates.';
 end if;
 if jsonb_typeof(a->'week')<>'array' or jsonb_array_length(a->'week') not between 1 and 7
    or not (a->'week' <@ '["Mon","Tue","Wed","Thu","Fri","Sat","Sun"]'::jsonb)
    or exists(select from jsonb_array_elements(a->'week') w group by w having count(*)>1) then
   raise exception using errcode='22023',message='Choose the usual school working days.';
 end if;
 if is_future then
   if lower(live->>'name')=lower(a->>'name') or exists(
      select from public.academyos_student_rollovers b where b.workspace_id=school and b.status='applied'
       and lower(a->>'name') in (lower(b.prior_year),lower(b.name))) then
     raise exception using errcode='22023',message='Choose a new name for the next academic year.';
   end if;
 elsif a->>'end'<live->>'start' or a->>'end'>=future->>'start' or lower(a->>'name')=lower(future->>'name')
    or exists(select from public.academyos_student_rollovers b where b.workspace_id=school and b.status='applied'
       and b.starts_on>(a->>'start')::date) then
   raise exception using errcode='22023',message='Keep the current calendar separate from previous and future years.';
 end if;
 foreach key in array array['terms','assessmentPeriods','holidays','campusExceptions'] loop
   if jsonb_typeof(a->key)<>'array' or jsonb_array_length(a->key)>2000 then
     raise exception using errcode='22023',message='Check the calendar lists and entry counts.';
   end if;
   allowed:=case key when 'terms' then array['id','name','start','end','lockedAt']
     when 'assessmentPeriods' then array['id','name','start','end','termId','lockedAt']
     when 'holidays' then array['id','name','date']
     else array['id','name','date','campusId','kind'] end;
   for item in select * from jsonb_array_elements(a->key) loop
     if jsonb_typeof(item)<>'object' or item-allowed<>'{}'
       or exists(select from jsonb_each(item) e where jsonb_typeof(e.value)<>'string') then
       raise exception using errcode='22023',message='Check the calendar entry fields.';
     end if;
   end loop;
   if key in ('terms','assessmentPeriods') and exists(
     select from jsonb_array_elements(a->key) n full join
        jsonb_array_elements(case when is_future then '[]'::jsonb else live->key end) o on n->'id'=o->'id'
      where n is distinct from o and (n ? 'lockedAt' or o ? 'lockedAt')
   ) then raise exception using errcode='40001',message='Reopen locked periods before editing them. Do not copy locks to a new year.'; end if;
 end loop;
end;
$$;

-- Keep existing calendars visible at rollout, with a baseline in history.
-- Prevent writes in the gap between the baseline snapshot and trigger setup.
lock table public.academyos_workspaces in share row exclusive mode;
insert into public.academyos_academic_publications(workspace_id,version,workspace_revision,action,actor_name,
 configuration,source_calendar,base_calendar,next_year)
 select id,1,revision,'published','School register',jsonb_build_object('academic',cal),cal,cal,false
 from public.academyos_workspaces cross join lateral (select public.academyos_calendar_fields(configuration->'academic') cal) s
 where cal->>'start'<>'' and cal->>'end'<>'';
select public.academyos_attach_change_feed('academyos_academic_publications');

-- Retain the reviewed roster and the exact original archive path, including
-- the period-lock trigger's equality check. This private function is called
-- only with the locked school's old configuration. Its slug is unique and
-- constrained to match that workspace. The write gate below independently
-- checks the school ID, applied batch and exact calendar.
alter function public.academyos_rollover_config(jsonb,jsonb,jsonb) rename to academyos_rollover_roster_config;
create function public.academyos_rollover_config(config jsonb,plan jsonb,next_year jsonb)
returns jsonb language plpgsql stable set search_path='' as $$
declare
 cal jsonb;
 result jsonb;
begin
 select public.academyos_future_calendar(w.id,config#>>'{academic,end}') into cal
 from public.academyos_workspaces w where w.slug=config#>>'{school,slug}';
 if cal is null or (cal->'name',cal->'start',cal->'end') is distinct from
    (next_year->'name',next_year->'start',next_year->'end') then
   raise exception using errcode='40001',message='Publish the matching next year in Calendar publishing before applying this rollover.';
 end if;
 result:=case when plan='[]' then config else public.academyos_rollover_roster_config(config,plan,next_year) end;
 return jsonb_set(result,'{academic}',(result->'academic')||cal);
end;
$$;

create function public.academyos_guard_calendar_publication()
returns trigger language plpgsql security definer set search_path='' as $$
declare
 prior jsonb:=public.academyos_calendar_fields(old.configuration->'academic');
 proposed jsonb:=public.academyos_calendar_fields(new.configuration->'academic');
 upcoming jsonb;
 event public.academyos_academic_period_events;
 collection text;
begin
 if prior=proposed then return new; end if;

 -- A new registration can only establish the base school year. A blank
 -- school may set this once. Neither path can insert unreviewed closures.
 if (tg_op='INSERT' or prior->>'start'='' or prior->>'end'='')
    and proposed->'terms'='[]' and proposed->'assessmentPeriods'='[]'
    and proposed->'holidays'='[]' and proposed->'campusExceptions'='[]'
    and not exists(select from public.academyos_academic_publications where workspace_id=new.id) then
   if proposed->>'start'<>'' and proposed->>'end'<>'' then
     insert into public.academyos_academic_publications(workspace_id,version,workspace_revision,action,
       actor_name,configuration,source_calendar,base_calendar,next_year)
     values(new.id,1,new.revision,'published','School register',jsonb_build_object('academic',proposed),proposed,proposed,false);
   end if;
   return new;
 end if;

 if tg_op='UPDATE' and new.revision=old.revision+1 then
   if exists(select from public.academyos_academic_publications e
     where e.workspace_id=new.id and e.workspace_revision=new.revision and e.change_xid=pg_current_xact_id()
       and e.action='published' and not e.next_year and e.configuration->'academic'=proposed
       and e.source_calendar=prior and e.actor_id=old.owner_id) then return new; end if;

   -- Permit only the single lock marker transition authorized by this exact RPC.
   select * into event from public.academyos_academic_period_events e
    where e.workspace_id=new.id and e.workspace_revision=new.revision and e.change_xid=pg_current_xact_id()
     and e.action in ('lock','reopen') and e.actor_id=old.owner_id;
   if found then
     collection:=case event.period_kind when 'term' then 'terms' else 'assessmentPeriods' end;
     if exists(select from jsonb_array_elements(prior->collection) with ordinality t(item,n)
         where item=event.before_entry and jsonb_set(prior,array[collection,(n-1)::text],event.after_entry)=proposed)
     then return new; end if;
   end if;

   if proposed->>'start'>prior->>'end' then
     upcoming:=public.academyos_future_calendar(new.id,prior->>'end');
     if proposed=upcoming and exists(
        select from public.academyos_student_rollovers b
        join public.academyos_student_rollover_events e on e.workspace_id=b.workspace_id and e.batch_id=b.id
        where b.workspace_id=new.id and b.applied_revision=new.revision and b.status='applied'
          and e.action='apply' and e.student_id is null and b.source_snapshot->'academic'=old.configuration->'academic'
          and new.configuration=public.academyos_rollover_config(old.configuration,b.decisions,
            jsonb_build_object('name',b.name,'start',b.starts_on,'end',b.ends_on))
     ) then return new; end if;
   end if;
 end if;
 raise exception using errcode='40001',message='Send calendar changes for coordinator review in Calendar publishing.';
end;
$$;
create trigger academyos_check_calendar_publication after insert or update of configuration on public.academyos_workspaces
 for each row execute function public.academyos_guard_calendar_publication();

-- Existing staff and family RPCs continue resolving their own campus scope
-- and merging exams, meetings and events. Reuse the scoped calendar renderer
-- for the active year, next publication and archived rollover calendars.
alter function public.academyos_school_calendar_snapshot(uuid,jsonb,date,text[],boolean,boolean)
 rename to academyos_single_year_snapshot;
create function public.academyos_school_calendar_snapshot(
 p_workspace uuid,p_config jsonb,p_month date,p_campuses text[],p_staff boolean,p_manage boolean
) returns jsonb language plpgsql stable set search_path='' as $$
declare
 month_label text:=to_char(p_month,'YYYY-MM');
 current_cal jsonb:=p_config->'academic';
 result jsonb;
 section jsonb;
 cal jsonb;
 key text;
begin
 for cal in
   select calendars.a from (
     select current_cal as a,1 priority
     union all
     select public.academyos_future_calendar(p_workspace,current_cal->>'end'),2
     union all
     select b.source_snapshot->'academic',3 from public.academyos_student_rollovers b
      where b.workspace_id=p_workspace and b.status='applied'
   ) calendars
   where left(a->>'start',7)<=month_label and left(a->>'end',7)>=month_label
   order by priority
 loop
   section:=public.academyos_single_year_snapshot(p_workspace,jsonb_set(p_config,'{academic}',cal),p_month,p_campuses,p_staff,p_manage);
   if result is null then
     result:=section;
   else
     result:=result||jsonb_build_object('otherAcademicYears',coalesce(result->'otherAcademicYears','[]')||jsonb_build_array(section->'academic'));
     foreach key in array array['terms','assessmentPeriods','holidays','campusExceptions'] loop
       result:=jsonb_set(result,array[key],(result->key)||(section->key));
     end loop;
   end if;
 end loop;
 return coalesce(result,public.academyos_single_year_snapshot(p_workspace,p_config,p_month,p_campuses,p_staff,p_manage));
end;
$$;

-- The student rollover flow needs at least one enrolment. Completely empty
-- schools can adopt a published calendar during that year without inventing
-- student decisions. Any roster or pending rollover requires the regular flow.
create function public.academyos_can_activate_calendar(school public.academyos_workspaces,upcoming jsonb)
returns boolean language sql stable set search_path='' as $$
 select upcoming is not null
   and public.academyos_transfer_today(school.configuration) between (upcoming->>'start')::date and (upcoming->>'end')::date
   and not exists(select from jsonb_array_elements(school.configuration->'students') s where nullif(s->>'graduatedOn','') is null)
   and not exists(select from jsonb_array_elements(school.configuration->'classes') c where jsonb_array_length(c->'studentIds')>0)
   and not exists(select from jsonb_array_elements(school.configuration->'campuses') c where jsonb_array_length(c->'studentIds')>0)
   and not exists(select from public.academyos_student_rollovers where workspace_id=school.id and status in ('preview','approved'))
   and not exists(select from public.academyos_student_transfers where workspace_id=school.id and applied_at is null and cancelled_at is null)
   and not exists(select from public.academyos_report_runs where workspace_id=school.id and academic_year=school.configuration#>>'{academic,name}'
       and status not in ('published','discarded','withdrawn'))
   and not exists(select from public.academyos_student_placements where workspace_id=school.id and
       (starts_on>=(upcoming->>'start')::date or ends_before>(upcoming->>'start')::date))
   and not exists(select from public.academyos_timetable_periods p join public.academyos_attendance_entries a on a.period_id=p.id
       where p.workspace_id=school.id and p.school_date>=(upcoming->>'start')::date);
$$;

create function public.academyos_academic_publications(
 p_workspace uuid,p_actor uuid,p_member text,p_revision integer,p_action text,p_values jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 school public.academyos_workspaces;
 head public.academyos_academic_publications;
 live jsonb;
 future jsonb;
 base jsonb;
 cal jsonb;
 who text;
 explanation text;
 first_id integer;
 ledger_action text;
 is_future boolean;
 changed boolean;
 result jsonb;
 batch_id uuid;
 today date;
 stale constant text:='This calendar changed. Refresh and review the latest version.';
begin
 if p_action is null or p_action not in ('read','save','submit','approve','return','publish','discard','activate')
   or jsonb_typeof(p_values) is distinct from 'object'
   or p_values-(case p_action when 'read' then array['before'] when 'save' then array['version','calendar']
     when 'approve' then array['version','comment'] when 'return' then array['version','comment']
     else array['version'] end)<>'{}' then
   raise exception using errcode='22023',message='Check the calendar action and fields.';
 end if;
 if p_action='read' then
   select * into school from public.academyos_workspaces where id=p_workspace for share;
 else
   select * into school from public.academyos_workspaces where id=p_workspace for no key update;
 end if;
 if not found or p_actor is null then raise exception using errcode='42501',message='School access is required.'; end if;
 if p_member is null then
   if school.owner_id<>p_actor or p_action in ('approve','return') then
     raise exception using errcode='42501',message='A different academic coordinator must review this calendar.';
   end if;
   who:=public.academyos_period_owner_name(school.configuration);
 else
   if p_action not in ('read','approve','return') then
     raise exception using errcode='42501',message='Only a School Admin can edit or publish a calendar.';
   end if;
   who:=public.academyos_calendar_reviewer(school,p_actor,p_member);
 end if;
 if p_revision is distinct from school.revision then raise exception using errcode='40001',message=stale; end if;
 today:=public.academyos_transfer_today(school.configuration);
 live:=public.academyos_calendar_fields(school.configuration->'academic');
 future:=public.academyos_future_calendar(p_workspace,live->>'end');
 select * into head from public.academyos_academic_publications where workspace_id=p_workspace order by version desc limit 1;
 changed:=head.source_calendar is distinct from live or exists(
    select from jsonb_array_elements(head.configuration#>'{academic,campusExceptions}') e
    where not exists(select from jsonb_array_elements(school.configuration->'campuses') c where c->'id'=e->'campusId')
 );
 if p_action='read' then
   if p_values ? 'before' then
     if jsonb_typeof(p_values->'before')<>'number' or (p_values->>'before') !~ '^[1-9][0-9]{0,9}$' then
       raise exception using errcode='22023',message='Choose a valid page of history.';
     end if;
     first_id:=(p_values->>'before')::int;
   end if;
 else
   if p_values->'version' is distinct from to_jsonb(case when head.status is null then 0 else head.version end) then
     raise exception using errcode='40001',message=stale;
   end if;
   if head.status is not null and changed and p_action<>'discard' then
     raise exception using errcode='40001',message='The school calendar changed. Discard this draft and start from the latest calendar.';
   end if;
   cal:=head.configuration->'academic';
   base:=head.base_calendar;
   is_future:=head.next_year;
   if p_action='save' then
     if head.status in ('submitted','approved') then
       raise exception using errcode='40001',message=stale;
     end if;
     cal:=p_values->'calendar';
     is_future:=live->>'start'<>'' and live->>'end'<>'' and cal->>'start'>live->>'end';
     perform public.academyos_check_calendar_fields(cal,live,future,p_workspace,is_future);
     base:=case when is_future then coalesce(future,live) else live end;
     ledger_action:='saved';
   elsif p_action='discard' then
     if head.status is null then raise exception using errcode='40001',message=stale; end if;
     ledger_action:='discarded';
   elsif p_action='submit' then
     if head.action is distinct from 'saved' then
       raise exception using errcode='40001',message='Save the draft before submitting it for review.';
     end if;
     ledger_action:='submitted';
   elsif p_action in ('approve','return') then
     if head.status is distinct from 'submitted' then raise exception using errcode='40001',message=stale; end if;
     if head.actor_id=p_actor then raise exception using errcode='42501',message='You cannot approve your own submission.'; end if;
     explanation:=nullif(btrim(p_values->>'comment'),'');
     if jsonb_typeof(p_values->'comment') not in ('string','null') or length(explanation)>500
       or translate(explanation,E'\n\r\t','') ~ '[[:cntrl:]]'
       or (p_action='return' and coalesce(explanation,'') !~ '[^[:space:]]') then
       raise exception using errcode='22023',message='Use a review comment of up to 500 characters. Explain any requested changes.';
     end if;
     ledger_action:=case when p_action='approve' then 'approved' else 'returned' end;
   elsif p_action='publish' then
     if head.status is distinct from 'approved' then
       raise exception using errcode='40001',message='A coordinator must approve this exact calendar before publication.';
     end if;
     perform public.academyos_calendar_reviewer(school,head.actor_id,head.member_id);
     perform public.academyos_check_calendar_fields(cal,live,future,p_workspace,is_future);
     explanation:=head.comment;
     ledger_action:='published';
   else
     if head.status is not null or not public.academyos_can_activate_calendar(school,future) then
       raise exception using errcode='40001',message='Use student rollover for existing enrolments. Empty schools can activate a published year during its dates.';
     end if;
     base:=live;
     cal:=future;
     is_future:=false;
     ledger_action:='activated';
   end if;

   -- Newly closed days cannot strand sessions that already appear on the
   -- timetable. The timetable writer and this action share the school lock.
   if p_action in ('publish','activate') and exists (
     select from public.academyos_timetable_periods t
     join jsonb_array_elements(school.configuration->'classes') c on c->>'id'=t.class_id
     where t.workspace_id=p_workspace and t.school_date between (cal->>'start')::date and (cal->>'end')::date
       and not coalesce(
         (select x->>'kind'='working_day' from jsonb_array_elements(cal->'campusExceptions') x
           where x->'campusId'=c->'campusId' and x->>'date'=t.school_date::text),
         (cal->'week') ? (array['Mon','Tue','Wed','Thu','Fri','Sat','Sun'])[extract(isodow from t.school_date)::int]
           and not (cal->'holidays' @> jsonb_build_array(jsonb_build_object('date',t.school_date))))
   ) then
     raise exception using errcode='40001',message='Move scheduled classes off the proposed closures before publishing.';
   end if;

   insert into public.academyos_academic_publications(workspace_id,version,workspace_revision,action,
    actor_id,member_id,actor_name,comment,configuration,source_calendar,base_calendar,next_year)
   values(p_workspace,coalesce(head.version,0)+1,p_revision+case when p_action in ('publish','activate') then 1 else 0 end,
     ledger_action,p_actor,p_member,who,explanation,
     jsonb_build_object('academic',cal,'campuses',coalesce((select jsonb_agg(jsonb_build_object('id',c->'id'))
        from jsonb_array_elements(school.configuration->'campuses') c),'[]')),live,base,is_future)
   returning * into head;
   changed:=false;

   if p_action='activate' then
     insert into public.academyos_student_rollovers(workspace_id,status,prior_year,name,starts_on,ends_on,
       source_snapshot,decisions,applied_revision)
     values(p_workspace,'applied',live->>'name',cal->>'name',(cal->>'start')::date,(cal->>'end')::date,
       jsonb_build_object('classes',school.configuration->'classes','academic',school.configuration->'academic',
          'students',school.configuration->'students','campuses',(select jsonb_agg(jsonb_build_object(
             'id',c->>'id','name',c->>'name','studentIds',c->'studentIds') order by c->>'id')
             from jsonb_array_elements(school.configuration->'campuses') c)),'[]',p_revision+1)
     returning id into batch_id;
     insert into public.academyos_student_rollover_events(workspace_id,batch_id,actor_id,actor_name,action)
       values(p_workspace,batch_id,p_actor,who,'apply');
   end if;
   if p_action in ('publish','activate') then
     update public.academyos_workspaces set revision=revision+1,updated_at=clock_timestamp(),
       configuration=case when is_future then configuration
         else jsonb_set(configuration,'{academic}',(configuration->'academic')||cal) end
       where id=p_workspace returning * into school;
     live:=public.academyos_calendar_fields(school.configuration->'academic');
     future:=public.academyos_future_calendar(p_workspace,live->>'end');
   end if;
 end if;
 with page as (
   select e.*,row_number() over(order by version desc) n
   from public.academyos_academic_publications e
   where e.workspace_id=p_workspace and (first_id is null or e.version<first_id)
     and (p_member is null or e.action not in ('saved','discarded'))
   order by e.version desc limit 21
 )
 select jsonb_build_object('events',coalesce(jsonb_agg(jsonb_build_object(
   'id',version,'at',recorded_at,'actor',actor_name,'action',action,'calendar',configuration->'academic',
   'comment',comment) order by version desc) filter(where n<=20),'[]'),'hasMore',count(*)>20)
 into result from page;
 return result||jsonb_build_object('revision',school.revision,'today',today,'current',live,'future',future,
   'canActivate',p_member is null and head.status is null and public.academyos_can_activate_calendar(school,future),
   'draft',case when head.status is not null and (p_member is null or head.status in ('submitted','approved')) then
     jsonb_build_object('version',head.version,'status',head.status,'base',head.base_calendar,
       'calendar',head.configuration->'academic','comment',head.comment,'stale',changed) end,
   'allocations',(select coalesce(jsonb_agg(public.academyos_allocation_snapshot(a) order by a.position),'[]')
     from public.academyos_teacher_allocations a where a.workspace_id=p_workspace and a.cancelled_at is null
       and (a.ends_on is null or a.ends_on>=today)));
exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow or numeric_value_out_of_range then
 raise exception using errcode='22023',message='Choose a valid academic year and calendar dates.';
end;
$$;

revoke all on function public.academyos_calendar_fields(jsonb),public.academyos_future_calendar(uuid,text),
 public.academyos_calendar_reviewer(public.academyos_workspaces,uuid,text),
 public.academyos_check_calendar_fields(jsonb,jsonb,jsonb,uuid,boolean),
 public.academyos_rollover_config(jsonb,jsonb,jsonb),public.academyos_guard_calendar_publication(),
 public.academyos_school_calendar_snapshot(uuid,jsonb,date,text[],boolean,boolean),
 public.academyos_can_activate_calendar(public.academyos_workspaces,jsonb),
 public.academyos_academic_publications(uuid,uuid,text,integer,text,jsonb)
 from public,anon,authenticated,service_role;
grant execute on function public.academyos_academic_publications(uuid,uuid,text,integer,text,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
