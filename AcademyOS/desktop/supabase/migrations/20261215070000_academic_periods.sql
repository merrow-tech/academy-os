begin;

-- Keep the existing versioned workspace write and year snapshot. Validate the
-- complete calendar together when a relevant part of that configuration changes.
create function public.academyos_guard_academic_periods()
returns trigger language plpgsql security invoker set search_path='' as $$
declare
  a jsonb:=new.configuration->'academic';
  prior jsonb:=old.configuration->'academic';
  term_rows jsonb:=coalesce(a->'terms','[]');
  assessments jsonb:=coalesce(a->'assessmentPeriods','[]');
  exceptions jsonb:=coalesce(a->'campusExceptions','[]');
  holidays jsonb:=coalesce(a->'holidays','[]');
  closed_days jsonb;
  campus_ids jsonb;
  year_start date;
  year_end date;
  collection jsonb;
  item jsonb;
  prev_end date;
  first_day date;
  last_day date;
  is_working boolean;
begin
  -- School setup may begin without any academic dates. Nor should unrelated
  -- writes force a legacy workspace to repair its old calendar.
  if (a->'start',a->'end',a->'week',a->'holidays',a->'terms',a->'assessmentPeriods',a->'campusExceptions')
      is not distinct from
     (prior->'start',prior->'end',prior->'week',prior->'holidays',prior->'terms',prior->'assessmentPeriods',prior->'campusExceptions')
     and (exceptions='[]' or new.configuration->'campuses' is not distinct from old.configuration->'campuses') then
    return new;
  end if;
  if term_rows='[]' and assessments='[]' and exceptions='[]' and holidays='[]'
    and coalesce(prior->'campusExceptions','[]')='[]' then return new; end if;

  if coalesce(a->>'start','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
     or coalesce(a->>'end','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise exception using errcode='22023',message='Set the academic year dates before adding calendar dates.';
  end if;
  year_start:=(a->>'start')::date;
  year_end:=(a->>'end')::date;
  if year_start<date '1900-01-01' or year_end>date '2100-12-31' or year_start>=year_end then
    raise exception using errcode='22023',message='Check the academic year dates.';
  end if;

  foreach collection in array array[term_rows,assessments,exceptions,holidays] loop
    if jsonb_typeof(collection)<>'array' or jsonb_array_length(collection)>2000 then
      raise exception using errcode='22023',message='Use up to 2,000 entries in each academic calendar list.';
    end if;
    if exists (
      select 1 from jsonb_array_elements(collection) r
      where jsonb_typeof(r->'id') is distinct from 'string' or length(btrim(r->>'id')) not between 1 and 64
        or r->>'id'<>btrim(r->>'id') or r->>'id' ~ '[[:cntrl:]]'
        or jsonb_typeof(r->'name') is distinct from 'string' or length(btrim(r->>'name')) not between 1 and 100
        or r->>'name'<>btrim(r->>'name') or r->>'name' ~ '[[:cntrl:]]'
    ) or exists (
      select 1 from jsonb_array_elements(collection) r group by r->>'id' having count(*)>1
    ) then
      raise exception using errcode='22023',message='Each calendar entry needs a name and a unique ID.';
    end if;
  end loop;

  -- Dates are inclusive. Sorting by start makes a shared boundary a conflict.
  foreach collection in array array[term_rows,assessments] loop
    prev_end:=null;
    for item in select r from jsonb_array_elements(collection) r order by r->>'start' loop
      if coalesce(item->>'start','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
         or coalesce(item->>'end','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
        raise exception using errcode='22023',message='Enter valid start and end dates for each period.';
      end if;
      first_day:=(item->>'start')::date;
      last_day:=(item->>'end')::date;
      if first_day<year_start or last_day>year_end or first_day>last_day then
        raise exception using errcode='22023',message='Each period must fit within the academic year.';
      end if;
      if first_day<=prev_end then
        raise exception using errcode='22023',message='Two terms or two assessment periods cannot share a date.';
      end if;
      prev_end:=last_day;
    end loop;
  end loop;
  if exists (
    select 1 from jsonb_array_elements(assessments) p left join jsonb_array_elements(term_rows) t
      on t->'id'=p->'termId'
    where t is null or p->>'start'<t->>'start' or p->>'end'>t->>'end'
  ) then
    raise exception using errcode='22023',message='An assessment period must fall inside its selected term.';
  end if;

  if exists (
    select 1 from jsonb_array_elements(holidays) h
    where coalesce(h->>'date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
       or (h->>'date')::date not between year_start and year_end
  ) or exists (
    select 1 from jsonb_array_elements(holidays) h group by h->>'date' having count(*)>1
  ) then
    raise exception using errcode='22023',message='School holidays need different dates within the academic year.';
  end if;

  -- The timetable writer locks this same workspace row. Check the reverse
  -- direction too, including removal of a previously authorised working day.
  if tg_op='UPDATE' and exceptions is distinct from coalesce(prior->'campusExceptions','[]') and exists (
    with changed_days as (
      select x->>'campusId' campus,(x->>'date')::date d
      from jsonb_array_elements(exceptions) x where x->>'kind'='holiday'
      union
      select x->>'campusId',(x->>'date')::date
      from jsonb_array_elements(prior->'campusExceptions') x
      where x->>'kind'='working_day' and not exists (
        select 1 from jsonb_array_elements(exceptions) y
        where y->>'kind'='working_day' and y->>'campusId'=x->>'campusId' and y->>'date'=x->>'date'
      ) and (not ((a->'week') ? (array['Mon','Tue','Wed','Thu','Fri','Sat','Sun'])[extract(isodow from (x->>'date')::date)::int])
        or holidays @> jsonb_build_array(jsonb_build_object('date',x->>'date')))
    )
    select 1 from changed_days cd
    join public.academyos_timetable_periods p on p.workspace_id=new.id and p.school_date=cd.d
    join jsonb_array_elements(new.configuration->'classes') c on c->>'id'=p.class_id and c->>'campusId'=cd.campus
    where cd.d between year_start and year_end
  ) then
    raise exception using errcode='P0001',message='Move or remove scheduled classes on the affected campus before making this a day off.';
  end if;
  if term_rows='[]' and exceptions='[]' then return new; end if;
  if jsonb_typeof(a->'week') is distinct from 'array' or jsonb_array_length(a->'week') not between 1 and 7
     or not (a->'week' <@ '["Mon","Tue","Wed","Thu","Fri","Sat","Sun"]'::jsonb)
     or exists(select 1 from jsonb_array_elements(a->'week') d group by d having count(*)>1) then
    raise exception using errcode='22023',message='Choose the usual school working days.';
  end if;
  if exceptions='[]' then return new; end if;
  if exists (
    select 1 from jsonb_array_elements(exceptions) x group by x->>'campusId',x->>'date' having count(*)>1
  ) then
    raise exception using errcode='22023',message='Each campus can have only one exception on a date.';
  end if;
  select coalesce(jsonb_object_agg(h->>'date',true),'{}') into closed_days from jsonb_array_elements(holidays) h;
  select coalesce(jsonb_agg(c->'id'),'[]') into campus_ids from jsonb_array_elements(new.configuration->'campuses') c;
  for item in select * from jsonb_array_elements(exceptions) loop
    if coalesce(item->>'kind','') not in ('holiday','working_day')
       or jsonb_typeof(item->'campusId') is distinct from 'string' or not (campus_ids ? (item->>'campusId'))
       or coalesce(item->>'date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
       or (item->>'date')::date not between year_start and year_end then
      raise exception using errcode='22023',message='Choose a campus, exception type and date within the academic year.';
    end if;
    first_day:=(item->>'date')::date;
    is_working:=(a->'week') ? (array['Mon','Tue','Wed','Thu','Fri','Sat','Sun'])[extract(isodow from first_day)::int]
      and not (closed_days ? (item->>'date'));
    if (item->>'kind'='working_day')=is_working then
      raise exception using errcode='22023',message='The campus exception must change the usual school schedule.';
    end if;
  end loop;
  return new;
exception when invalid_datetime_format or datetime_field_overflow then
  raise exception using errcode='22023',message='Enter a real date for each academic calendar entry.';
end;
$$;
revoke all on function public.academyos_guard_academic_periods() from public,anon,authenticated,service_role;
create trigger academyos_guard_academic_periods before insert or update of configuration
  on public.academyos_workspaces for each row execute function public.academyos_guard_academic_periods();

-- Reuse the campus scope resolved by the staff and family RPCs. Only include
-- intersecting periods and the public fields needed to display each entry.
create or replace function public.academyos_school_calendar_snapshot(
 p_workspace uuid,p_config jsonb,p_month date,p_campuses text[],p_staff boolean,p_manage boolean
) returns jsonb language plpgsql stable security invoker set search_path=''
as $$
begin
 if p_month is null or p_month not between date '1900-01-01' and date '2100-12-01'
  or extract(day from p_month)<>1 then
  raise exception using errcode='22023',message='Choose a valid calendar month.';
 end if;
 return (
  with campuses as materialized (
   select c->>'id' as id,c->>'name' as name from jsonb_array_elements(p_config->'campuses') c
  ), visible_campuses as materialized (
   select id,name from campuses where p_manage or id=any(p_campuses)
  ), exceptions as materialized (
   select x->>'id' as id,x->>'name' as name,x->>'date' as date,x->>'kind' as kind,
    c.id as "campusId",c.name as "campusName"
   from jsonb_array_elements(coalesce(p_config#>'{academic,campusExceptions}','[]')) x
   join visible_campuses c on c.id=x->>'campusId'
   where left(x->>'date',7)=to_char(p_month,'YYYY-MM')
  )
  select jsonb_build_object(
   'academic',jsonb_build_object('name',p_config#>>'{academic,name}',
    'start',p_config#>>'{academic,start}','end',p_config#>>'{academic,end}'),
   'terms',coalesce((
    select jsonb_agg(jsonb_build_object('id',t->>'id','name',t->>'name','start',t->>'start','end',t->>'end')
      order by t->>'start',t->>'id')
    from jsonb_array_elements(coalesce(p_config#>'{academic,terms}','[]')) t
    where left(t->>'start',7)<=to_char(p_month,'YYYY-MM') and left(t->>'end',7)>=to_char(p_month,'YYYY-MM')
   ),'[]'),
   'assessmentPeriods',coalesce((
    select jsonb_agg(jsonb_build_object('id',p->>'id','name',p->>'name','termId',p->>'termId',
      'start',p->>'start','end',p->>'end') order by p->>'start',p->>'id')
    from jsonb_array_elements(coalesce(p_config#>'{academic,assessmentPeriods}','[]')) p
    where left(p->>'start',7)<=to_char(p_month,'YYYY-MM') and left(p->>'end',7)>=to_char(p_month,'YYYY-MM')
   ),'[]'),
   'campusExceptions',coalesce((
    select jsonb_agg(to_jsonb(x) order by x.date,x."campusName",x.id) from exceptions x
   ),'[]'),
   'holidays',coalesce((
    select jsonb_agg(jsonb_build_object('id',h->>'id','name',h->>'name','date',h->>'date')
     order by h->>'date',h->>'name',h->>'id')
    from jsonb_array_elements(coalesce(p_config#>'{academic,holidays}','[]')) h
    where left(h->>'date',7)=to_char(p_month,'YYYY-MM')
     -- Keep a shared holiday unless every campus in this view reopens.
     and (not exists(select 1 from visible_campuses) or exists (
       select 1 from visible_campuses c where not exists (
         select 1 from exceptions x where x."campusId"=c.id and x.date=h->>'date' and x.kind='working_day'
       )
     ))
   ),'[]'),
   'events',coalesce((
    select jsonb_agg(jsonb_build_object(
     'id',e.id,'title',e.title,'kind',e.kind,'date',e.school_date,'campusId',e.campus_id,
     'campusName',case when e.campus_id is not null then coalesce(c.name,'Former campus') end,
     'startsAt',to_char(e.starts_at,'HH24:MI'),'endsAt',to_char(e.ends_at,'HH24:MI'),
     'location',e.location,'details',e.details,'revision',e.revision
    ) order by e.school_date,e.starts_at nulls first,e.id)
    from public.academyos_school_calendar_events e
    left join campuses c on c.id=e.campus_id
    where e.workspace_id=p_workspace and e.cancelled_at is null
     and e.school_date>=p_month and e.school_date<p_month+interval '1 month'
     and (p_staff or e.kind='event')
     and (e.campus_id is null or p_manage or (c.id is not null and e.campus_id=any(p_campuses)))
   ),'[]'),
   'campuses',case when p_manage then coalesce((
    select jsonb_agg(to_jsonb(c) order by lower(c.name),c.id) from campuses c
   ),'[]') else '[]'::jsonb end
  )
 );
end;
$$;

-- The saved rollover keeps the source calendar. The next year starts without
-- dated entries from the previous year, but keeps the school week.
create or replace function public.academyos_rollover_config(config jsonb, plan jsonb, next_year jsonb)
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
 select config||jsonb_build_object('academic',(config->'academic')||next_year||jsonb_build_object(
   'holidays','[]'::jsonb,'terms','[]'::jsonb,'assessmentPeriods','[]'::jsonb,'campusExceptions','[]'::jsonb),
  'students',students,'classes',classes,'campuses',(select jsonb_agg(jsonb_set(c,'{studentIds}',ids) order by n) from locations))
 from updated_classes,updated_students;
$$;

commit;
