begin;

-- Only the trigger and the lock RPC write this history. Names and dates are
-- snapshots so removed periods, later renames and year rollover stay legible.
create table public.academyos_academic_period_events (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.academyos_workspaces(id) on delete cascade,
  workspace_revision integer not null,
  change_xid xid8 not null default pg_current_xact_id(),
  actor_id uuid not null,
  actor_name text not null,
  recorded_at timestamptz not null default clock_timestamp(),
  period_kind text not null check (period_kind in ('term','assessment')),
  period_id text not null,
  action text not null check (action in ('create','edit','remove','lock','reopen','archive')),
  reason text,
  before_entry jsonb,
  after_entry jsonb,
  check (case when action='reopen' then reason is not null and length(reason) between 5 and 500 else reason is null end),
  check (before_entry is not null or after_entry is not null)
);
create index academyos_period_history on public.academyos_academic_period_events(workspace_id,id desc);
create unique index academyos_period_lock_revision on public.academyos_academic_period_events(workspace_id,workspace_revision)
  where action in ('lock','reopen');
alter table public.academyos_academic_period_events enable row level security;
revoke all on public.academyos_academic_period_events from public,anon,authenticated,service_role;
grant select on public.academyos_academic_period_events to service_role;

create function public.academyos_period_owner_name(config jsonb)
returns text language sql immutable set search_path='' as $$
  select coalesce((select nullif(btrim(m->>'name'),'')
    from jsonb_array_elements(config->'members') m
    where lower(m->>'email')=lower(config#>>'{school,email}') and m->>'role'='School Admin'
    limit 1),'School Admin');
$$;
revoke all on function public.academyos_period_owner_name(jsonb) from public,anon,authenticated,service_role;

-- AFTER lets the existing academic calendar guard validate ranges first and
-- lets an initial school setup reference its newly inserted workspace row.
create function public.academyos_track_academic_periods()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  prior jsonb:=old.configuration->'academic';
  proposed jsonb:=new.configuration->'academic';
  actor uuid:=new.owner_id;
  label text;
  is_archive boolean:=false;
  locked_terms jsonb;
  protected_dates datemultirange;
  item record;
  collection text;
  change_kind text;
  locked_message constant text:='This academic period is locked. Reopen it before changing its dates or schedule.';
begin
  -- Check year-only changes too. The new calendar must not claim that dates
  -- protected by an archived term or assessment are open for editing.
  if (prior->>'start',prior->>'end') is distinct from (proposed->>'start',proposed->>'end') and exists (
    select 1 from public.academyos_academic_period_events
    where workspace_id=new.id and action='archive' and before_entry->>'lockedAt' is not null
      and before_entry->>'start'<=proposed->>'end' and before_entry->>'end'>=proposed->>'start'
  ) then
    raise exception 'Choose academic year dates that do not overlap a locked period from a previous year.';
  end if;
  if (prior->'terms',prior->'assessmentPeriods',prior->'holidays',prior->'campusExceptions',prior->'week')
     is not distinct from
     (proposed->'terms',proposed->'assessmentPeriods',proposed->'holidays',proposed->'campusExceptions',proposed->'week')
  then return new; end if;

  -- Rollover records its approved batch and the actual actor before switching
  -- years. Only the exact applied snapshot is allowed to clear locked dates.
  if tg_op='UPDATE' and new.revision=old.revision+1 and prior->>'start' is distinct from proposed->>'start' then
    select e.actor_id,e.actor_name into actor,label
    from public.academyos_student_rollovers b
    join public.academyos_student_rollover_events e on e.batch_id=b.id and e.workspace_id=b.workspace_id
    where b.workspace_id=new.id and b.applied_revision=new.revision and b.status='applied'
      and e.action='apply' and e.student_id is null and b.source_snapshot->'academic'=prior
      and new.configuration=public.academyos_rollover_config(old.configuration,b.decisions,
        jsonb_build_object('name',b.name,'start',b.starts_on,'end',b.ends_on));
    is_archive:=found;
  end if;
  if not is_archive then
    actor:=new.owner_id;
    label:=public.academyos_period_owner_name(coalesce(old.configuration,new.configuration));
    select coalesce(jsonb_agg(t->'id'),'[]') into locked_terms
      from jsonb_array_elements(prior->'terms') t where t ? 'lockedAt';
    select range_agg(daterange((p->>'start')::date,(p->>'end')::date,'[]')) into protected_dates
      from jsonb_array_elements(coalesce(prior->'terms','[]') || coalesce(prior->'assessmentPeriods','[]')) p
      where p ? 'lockedAt';

    if protected_dates is not null then
      -- A change in either direction matters, including a move out of a lock.
      foreach collection in array array['holidays','campusExceptions'] loop
        if prior->collection is distinct from proposed->collection and exists (
          select 1 from jsonb_array_elements(prior->collection) x
          full join jsonb_array_elements(proposed->collection) y on x->>'id'=y->>'id'
          where x is distinct from y
            and (protected_dates @> (x->>'date')::date or protected_dates @> (y->>'date')::date)
        ) then raise exception using errcode='40001',message=locked_message; end if;
      end loop;
      if prior->'week' is distinct from proposed->'week' and exists (
        select 1 from unnest(protected_dates) r
        cross join lateral generate_series(0,least(6,upper(r)-lower(r)-1)) n
        cross join lateral (select (array['Mon','Tue','Wed','Thu','Fri','Sat','Sun'])
          [extract(isodow from lower(r)+n)::integer] as weekday) d
        where (prior->'week' ? weekday) is distinct from (proposed->'week' ? weekday)
      ) then raise exception using errcode='40001',message=locked_message; end if;
    end if;
  end if;

  foreach collection in array array['terms','assessmentPeriods'] loop
    if prior->collection is not distinct from proposed->collection then continue; end if;
    change_kind:=case when collection='terms' then 'term' else 'assessment' end;
    for item in
      select coalesce(x->>'id',y->>'id') id,x previous,y next_entry
      from jsonb_array_elements(prior->collection) x
      full join jsonb_array_elements(proposed->collection) y on x->>'id'=y->>'id'
      where x is distinct from y
    loop
      if not is_archive then
        if change_kind='assessment' and
          (locked_terms ? (item.previous->>'termId') or locked_terms ? (item.next_entry->>'termId'))
        then raise exception using errcode='40001',message=locked_message; end if;
        if item.previous ? 'lockedAt' or item.next_entry ? 'lockedAt' then
          -- A write is authorized only by the exact private audit row inserted
          -- by the RPC in this transaction. Client-supplied markers never count.
          if tg_op='UPDATE' and new.revision=old.revision+1 and exists (
            select 1 from public.academyos_academic_period_events e
            where e.workspace_id=new.id and e.workspace_revision=new.revision and e.actor_id=old.owner_id
              and e.action in ('lock','reopen') and e.period_kind=change_kind and e.period_id=item.id
              and e.before_entry=item.previous and e.after_entry=item.next_entry
              and e.change_xid=pg_current_xact_id()
          ) then continue; end if;
          raise exception using errcode='40001',message=locked_message;
        end if;
      end if;
      insert into public.academyos_academic_period_events
        (workspace_id,workspace_revision,actor_id,actor_name,period_kind,period_id,action,before_entry,after_entry)
      values (new.id,new.revision,actor,label,change_kind,item.id,
        case when is_archive then 'archive' when item.previous is null then 'create'
          when item.next_entry is null then 'remove' else 'edit' end,item.previous,item.next_entry);
    end loop;
  end loop;
  return new;
end;
$$;
revoke all on function public.academyos_track_academic_periods() from public,anon,authenticated,service_role;
create trigger academyos_track_academic_periods after insert or update of configuration
  on public.academyos_workspaces for each row execute function public.academyos_track_academic_periods();

create function public.academyos_change_period_lock(
  p_workspace uuid,p_owner uuid,p_revision integer,p_kind text,p_id text,p_action text,p_reason text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  school public.academyos_workspaces;
  collection text;
  current_entry jsonb;
  next_entry jsonb;
  position_index integer;
  changed_at timestamptz;
  explanation text;
begin
  select * into school from public.academyos_workspaces where id=p_workspace and owner_id=p_owner for update;
  if not found then
    raise exception using errcode='42501',message='School Admin access is required.';
  end if;
  if school.revision is distinct from p_revision then
    raise exception using errcode='40001',message='The academic year changed. Reload before continuing.';
  end if;
  if p_kind is null or p_kind not in ('term','assessment') or p_action is null or p_action not in ('lock','reopen') then
    raise exception using errcode='22023',message='Choose a period and a valid lock action.';
  end if;
  collection:=case when p_kind='term' then 'terms' else 'assessmentPeriods' end;
  select entry,(n-1)::integer into current_entry,position_index
    from jsonb_array_elements(school.configuration->'academic'->collection) with ordinality p(entry,n)
    where entry->>'id'=p_id;
  if not found then
    raise exception using errcode='22023',message='Choose a period in this academic year.';
  end if;
  if p_kind='assessment' and exists (
    select 1 from jsonb_array_elements(school.configuration#>'{academic,terms}') t
    where t->>'id'=current_entry->>'termId' and t ? 'lockedAt'
  ) then
    raise exception using errcode='40001',message='Reopen the term before changing its assessment periods.';
  end if;
  changed_at:=clock_timestamp();
  if p_action='lock' then
    if p_reason is not null then
      raise exception using errcode='22023',message='A reason is only used when reopening a period.';
    end if;
    if current_entry ? 'lockedAt' then
      raise exception using errcode='40001',message='This period is already locked.';
    end if;
    if (current_entry->>'end')::date >= public.academyos_transfer_today(school.configuration) then
      raise exception using errcode='22023',message='Wait until the day after this period ends to lock it.';
    end if;
    next_entry:=current_entry||jsonb_build_object('lockedAt',changed_at);
  else
    explanation:=regexp_replace(p_reason,'^[[:space:]]+|[[:space:]]+$','','g');
    if explanation is null or length(explanation) not between 5 and 500 or explanation ~ '[[:cntrl:]]' then
      raise exception using errcode='22023',message='Enter a reason of 5 to 500 characters on one line.';
    end if;
    if not (current_entry ? 'lockedAt') then
      raise exception using errcode='40001',message='This period is already open.';
    end if;
    next_entry:=current_entry-'lockedAt';
  end if;

  insert into public.academyos_academic_period_events
    (workspace_id,workspace_revision,actor_id,actor_name,recorded_at,period_kind,period_id,action,reason,before_entry,after_entry)
  values (p_workspace,p_revision+1,p_owner,public.academyos_period_owner_name(school.configuration),
    changed_at,p_kind,p_id,p_action,explanation,current_entry,next_entry);
  update public.academyos_workspaces set revision=p_revision+1,updated_at=changed_at,
    configuration=jsonb_set(school.configuration,array['academic',collection,position_index::text],next_entry,false)
    where id=p_workspace;
  return jsonb_build_object('revision',p_revision+1);
end;
$$;
revoke all on function public.academyos_change_period_lock(uuid,uuid,integer,text,text,text,text)
  from public,anon,authenticated,service_role;
grant execute on function public.academyos_change_period_lock(uuid,uuid,integer,text,text,text,text)
  to service_role;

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
    select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id',t->>'id','name',t->>'name','start',t->>'start','end',t->>'end','lockedAt',t->>'lockedAt'))
      order by t->>'start',t->>'id')
    from jsonb_array_elements(coalesce(p_config#>'{academic,terms}','[]')) t
    where left(t->>'start',7)<=to_char(p_month,'YYYY-MM') and left(t->>'end',7)>=to_char(p_month,'YYYY-MM')
   ),'[]'),
   'assessmentPeriods',coalesce((
    select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id',p->>'id','name',p->>'name','termId',p->>'termId',
      'start',p->>'start','end',p->>'end','lockedAt',p->>'lockedAt')) order by p->>'start',p->>'id')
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

notify pgrst, 'reload schema';
commit;
