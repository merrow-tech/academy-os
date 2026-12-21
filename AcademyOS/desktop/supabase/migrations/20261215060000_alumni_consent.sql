begin;

-- The bridge to a graduate is private. Neither the staff directory nor its
-- change feed needs a student id, a portal link, or an academic record.
create table public.academyos_alumni_consents (
  workspace_id uuid not null references public.academyos_workspaces(id) on delete cascade,
  student_id text not null,
  campus_id text not null,
  user_id uuid not null,
  link_id uuid not null unique,
  person_id uuid not null unique,
  opted_in boolean not null,
  revision integer not null check (revision > 0),
  changed_at timestamptz not null,
  primary key (workspace_id,student_id),
  foreign key (workspace_id,campus_id,person_id)
    references public.academyos_alumni_people(workspace_id,campus_id,id) deferrable initially deferred
);
create index academyos_alumni_consents_owner on public.academyos_alumni_consents(user_id);
create index academyos_alumni_consents_campus on public.academyos_alumni_consents(workspace_id,campus_id) where opted_in;

-- No email or profile snapshot in the audit trail. Keep a campus-scoped lookup
-- key to stop a manual directory entry from overriding a previous withdrawal.
create table public.academyos_alumni_consent_events (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.academyos_workspaces(id) on delete cascade,
  student_id text not null,
  campus_id text not null,
  actor_id uuid not null,
  link_id uuid not null,
  person_id uuid not null,
  superseded_person_id uuid,
  contact_key bytea not null,
  action text not null check (action in ('opt_in','withdraw')),
  purpose text not null default 'events_and_mentoring_v1',
  revision integer not null check (revision > 0),
  occurred_at timestamptz not null,
  unique(workspace_id,student_id,revision)
);
create index academyos_alumni_consent_contact on public.academyos_alumni_consent_events(workspace_id,campus_id,contact_key);
alter table public.academyos_alumni_consents enable row level security;
alter table public.academyos_alumni_consent_events enable row level security;
revoke all on public.academyos_alumni_consents,public.academyos_alumni_consent_events
  from public,anon,authenticated,service_role;
revoke all on sequence public.academyos_alumni_consent_events_id_seq from public,anon,authenticated,service_role;

-- Graduation removes the student from the current roster. Only an applied
-- decision gives us the former campus. Never accept a caller-supplied campus.
create function public.academyos_eligible_alumni(p_actor uuid,p_email text)
returns table(link_id uuid,workspace_id uuid,student_id text,campus_id text,graduate_name text,batch integer)
language sql stable security invoker set search_path='' as $$
  select f.id,f.workspace_id,f.student_id,c->>'id',btrim(s->>'name'),extract(year from r.starts_on)::integer
  from public.academyos_family_links f
  join public.academyos_workspaces w on w.id=f.workspace_id
  join public.academyos_student_rollovers r on r.workspace_id=w.id and r.status='applied'
  join lateral jsonb_array_elements(w.configuration->'students') s
    on s->>'id'=f.student_id and s->>'graduatedOn'=to_char(r.starts_on,'YYYY-MM-DD')
  join lateral jsonb_array_elements(r.decisions) d
    on d->>'studentId'=f.student_id and d->>'action'='graduate'
  join lateral jsonb_array_elements(w.configuration->'campuses') c on c->>'id'=d#>>'{source,campusId}'
  where f.user_id=p_actor and f.email=p_email and f.role='student'
    and f.revoked_at is null and f.accepted_at is not null
    and public.academyos_family_invite_eligible(w.configuration,f.student_id,'student')
    and not exists (
      select 1 from public.academyos_alumni_consents other
      where other.workspace_id=f.workspace_id and other.student_id=f.student_id and other.user_id<>p_actor
    );
$$;
revoke all on function public.academyos_eligible_alumni(uuid,text) from public,anon,authenticated,service_role;

create function public.academyos_alumni_consent(
  p_actor uuid,p_email text,p_action text,p_link uuid,p_expected integer
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  school uuid;
  sid text;
  graduate record;
  current_choice public.academyos_alumni_consents;
  joining boolean:=p_action='opt_in';
  contact text:=lower(btrim(p_email));
  replaced uuid;
  person uuid;
  changed timestamptz;
  choices jsonb;
begin
  if p_actor is null or coalesce(contact,'')='' then
    raise exception using errcode='42501',message='A verified account is required.';
  end if;
  if p_action='available' then
    return jsonb_build_object('available',
      exists(select 1 from public.academyos_alumni_consents where user_id=p_actor)
      or exists(select 1 from public.academyos_eligible_alumni(p_actor,contact)));
  end if;
  if p_action is null or p_action not in ('read','opt_in','withdraw') or
    (p_action<>'read' and (p_link is null or p_expected is null or p_expected not between 0 and 2147483646)) then
    raise exception using errcode='22023',message='Invalid alumni preference.';
  end if;

  if p_action<>'read' then
    if joining then
      select workspace_id,student_id into school,sid from public.academyos_family_links
        where id=p_link and user_id=p_actor and email=contact and role='student'
          and accepted_at is not null and revoked_at is null;
    else
      -- Withdrawal follows the original owner even if their school link was
      -- revoked, the student portal closed or their verified email changed.
      select ac.workspace_id,ac.student_id into school,sid from public.academyos_alumni_consents ac
        where ac.user_id=p_actor and (ac.link_id=p_link or exists (
          -- The school may have reissued the student link to the same account.
          select 1 from public.academyos_family_links f where f.id=p_link and f.user_id=p_actor
            and f.workspace_id=ac.workspace_id and f.student_id=ac.student_id
            and f.role='student' and f.accepted_at is not null
        ));
    end if;
    if school is null then
      raise exception using errcode='42501',message='No matching graduate account.';
    end if;

    -- Staff directory and mentor writes hold FOR SHARE on the same school.
    perform 1 from public.academyos_workspaces where id=school for no key update;
    if joining then
      perform 1 from public.academyos_family_links where id=p_link for share;
      select * into graduate from public.academyos_eligible_alumni(p_actor,contact) e
        where e.link_id=p_link and e.workspace_id=school and e.student_id=sid;
      if not found then
        raise exception using errcode='42501',message='An accepted graduate link is required.';
      end if;
    end if;
    select * into current_choice from public.academyos_alumni_consents
      where workspace_id=school and student_id=sid for update;
    if found and current_choice.user_id<>p_actor then
      raise exception using errcode='42501',message='No matching graduate account.';
    end if;
    if coalesce(current_choice.revision,0)<>p_expected then
      if current_choice.revision=p_expected+1 and current_choice.opted_in=joining and
        (not joining or current_choice.link_id=p_link) then
        -- Lost response to the previous request. Return its result without another audit row.
        p_action:='read';
      else
        raise exception using errcode='40001',message='Refresh your alumni preference.';
      end if;
    end if;
    if p_action<>'read' and current_choice.opted_in is distinct from joining then
      changed:=clock_timestamp();
      if joining then
        if exists (
          select 1 from public.academyos_alumni_consents ac
          join public.academyos_alumni_people ap on ap.id=ac.person_id
          where ac.workspace_id=school and ac.campus_id=graduate.campus_id and ac.opted_in and lower(ap.email)=contact
        ) then
          raise exception using errcode='23505',message='Contact already in use.';
        end if;
        -- Supersede a manually entered record, never inherit its contact or employment fields.
        update public.academyos_alumni_people set archived_at=changed,updated_by=p_actor,
          updated_at=changed,revision=revision+1
        where workspace_id=school and campus_id=graduate.campus_id and lower(email)=contact and archived_at is null
        returning id into replaced;
        person:=gen_random_uuid();
        insert into public.academyos_alumni_people
          (id,workspace_id,campus_id,name,batch,email,phone,occupation,organisation,city,updated_by,updated_at)
          values(person,school,graduate.campus_id,graduate.graduate_name,graduate.batch,contact,'','','','',p_actor,changed);
        insert into public.academyos_alumni_consents
          (workspace_id,student_id,campus_id,user_id,link_id,person_id,opted_in,revision,changed_at)
          values(school,sid,graduate.campus_id,p_actor,p_link,person,true,p_expected+1,changed)
        on conflict(workspace_id,student_id) do update set
          campus_id=excluded.campus_id,link_id=p_link,person_id=person,opted_in=true,revision=p_expected+1,changed_at=changed
        returning * into current_choice;
      else
        person:=current_choice.person_id;
        select email into strict contact from public.academyos_alumni_people where id=person for update;
        update public.academyos_alumni_people set archived_at=changed,updated_at=changed,
          updated_by=p_actor,revision=revision+1,name='Former mentor',email='',phone='',occupation='',organisation='',city=''
          where id=person;
        update public.academyos_alumni_consents set opted_in=false,revision=p_expected+1,changed_at=changed
          where workspace_id=school and student_id=sid returning * into current_choice;
      end if;
      insert into public.academyos_alumni_consent_events
        (workspace_id,student_id,campus_id,actor_id,link_id,person_id,superseded_person_id,contact_key,action,revision,occurred_at)
        values(school,sid,current_choice.campus_id,p_actor,p_link,person,replaced,sha256(convert_to(contact,'UTF8')),p_action,p_expected+1,changed);
    end if;
  end if;

  -- Return this account's choices only. An inactive link can never reveal
  -- current student details, nor prevent the owner from withdrawing.
  with eligible as (
    select * from public.academyos_eligible_alumni(p_actor,lower(btrim(p_email)))
  ), own as (
    select * from public.academyos_alumni_consents where user_id=p_actor
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'link',coalesce(e.link_id,o.link_id),
    'school',w.school_name,'campus',coalesce(c->>'name','Former campus'),
    'batch',coalesce(e.batch,a.batch),
    'name',case when o.opted_in then a.name else coalesce(e.graduate_name,'Graduate') end,
    'email',case when o.opted_in then a.email when e.link_id is not null then lower(btrim(p_email)) else '' end,
    'status',case when o.opted_in then 'opted_in' when o.opted_in is false then 'withdrawn' else 'not_joined' end,
    'canJoin',e.link_id is not null,'revision',coalesce(o.revision,0),'changedAt',o.changed_at,
    'history',coalesce((select jsonb_agg(jsonb_build_object('action',h.action,'at',h.occurred_at) order by h.revision desc)
      from public.academyos_alumni_consent_events h
      where h.workspace_id=o.workspace_id and h.student_id=o.student_id and h.actor_id=p_actor),'[]')
  ) order by w.school_name,coalesce(e.link_id,o.link_id)),'[]') into choices
  from eligible e full join own o using(workspace_id,student_id)
  join public.academyos_workspaces w on w.id=coalesce(o.workspace_id,e.workspace_id)
  left join public.academyos_alumni_people a on a.id=o.person_id
  left join lateral jsonb_array_elements(w.configuration->'campuses') c on c->>'id'=coalesce(e.campus_id,o.campus_id);
  return jsonb_build_object('choices',choices);
end;
$$;
revoke all on function public.academyos_alumni_consent(uuid,text,text,uuid,integer) from public,anon,authenticated,service_role;
grant execute on function public.academyos_alumni_consent(uuid,text,text,uuid,integer) to service_role;

-- Staff can keep directory records, but only a graduate can allow contact.
-- Preserve the existing campus, revision and role checks on all five RPCs.
create or replace function public.academyos_read_alumni(
  p_workspace uuid,p_revision integer,p_actor uuid,p_member text,p_campus text,p_view text,p_query text,p_page integer
) returns jsonb language plpgsql security definer set search_path=''
as $$
declare
  campuses jsonb:=public.academyos_alumni_campuses(p_workspace,p_revision,p_actor,p_member);
  campus text:=coalesce(p_campus,campuses->0->>'id');
  people jsonb:='[]';
  events jsonb:='[]';
  upcoming jsonb;
  person_count bigint;
  opted_count bigint;
  upcoming_count bigint;
  has_more boolean;
begin
  if p_view is null or p_view not in ('directory','events') or p_query is null or length(p_query)>100
    or p_page is null or p_page not between 0 and 100000 then
    raise exception using errcode='22023',message='Choose a valid register and page.';
  end if;
  if p_campus is not null and not exists(select 1 from jsonb_array_elements(campuses) c where c->>'id'=p_campus) then
    raise exception using errcode='42501',message='Choose a campus assigned to you.';
  end if;

  select count(*) into person_count from public.academyos_alumni_people
    where workspace_id=p_workspace and campus_id=campus and archived_at is null;
  select count(*) into opted_count from public.academyos_alumni_consents
    where workspace_id=p_workspace and campus_id=campus and opted_in;
  with scheduled as materialized (
    select id,title,starts_at as "startsAt",ends_at as "endsAt",venue,description,status,revision
    from public.academyos_alumni_events
    where workspace_id=p_workspace and campus_id=campus and status='scheduled' and starts_at>=statement_timestamp()
  )
  select (select count(*) from scheduled),coalesce(jsonb_agg(to_jsonb(e) order by e."startsAt",e.id),'[]')
  into upcoming_count,upcoming
  from (select * from scheduled order by "startsAt",id limit 5) e;

  if p_view='directory' then
    select coalesce(jsonb_agg(to_jsonb(r)-'position' order by position) filter(where position<=24),'[]'),count(*)>24
    into people,has_more from (
      select page.*,row_number() over(order by lower(name),id) as position from (
        select a.id,a.name,a.batch,case when ac.opted_in then a.email else '' end as email,
          '' as phone,a.occupation,a.organisation,a.city,a.revision,ac.changed_at as "consentAt"
        from public.academyos_alumni_people a
        left join public.academyos_alumni_consents ac on ac.person_id=a.id and ac.opted_in
        where a.workspace_id=p_workspace and a.campus_id=campus and a.archived_at is null
          and (p_query='' or strpos(lower(name),lower(p_query))>0 or batch::text=p_query)
        order by lower(name),id limit 25 offset p_page*24
      ) page
    ) r;
  else
    select coalesce(jsonb_agg(to_jsonb(r)-'position' order by position) filter(where position<=24),'[]'),count(*)>24
    into events,has_more from (
      select page.*,row_number() over(order by "startsAt" desc,id) as position from (
        select id,title,starts_at as "startsAt",ends_at as "endsAt",venue,description,status,revision
        from public.academyos_alumni_events
        where workspace_id=p_workspace and campus_id=campus
          and (p_query='' or strpos(lower(title),lower(p_query))>0)
        order by starts_at desc,id limit 25 offset p_page*24
      ) page
    ) r;
  end if;
  return jsonb_build_object('campuses',campuses,'campusId',campus,'people',people,'events',events,
    'upcoming',upcoming,'counts',jsonb_build_object('alumni',person_count,'optedIn',opted_count,'upcoming',upcoming_count),'hasMore',has_more);
end;
$$;

create or replace function public.academyos_save_alumni_person(
  p_workspace uuid,p_revision integer,p_actor uuid,p_member text,p_campus text,
  p_id uuid,p_expected integer,p_data jsonb,p_archive boolean
) returns void language plpgsql security definer set search_path=''
as $$
begin
  perform public.academyos_require_alumni_campus(p_workspace,p_revision,p_actor,p_member,p_campus);
  if p_id is null or p_expected is null or p_expected not between 0 and 2147483646
    or p_archive is null or (p_archive and p_expected=0) then
    raise exception using errcode='22023',message='Choose a valid alumni record.';
  end if;
  if exists (
    select 1 from public.academyos_alumni_consents ac
    where ac.workspace_id=p_workspace and ac.campus_id=p_campus and ac.person_id=p_id
  ) or (not p_archive and exists (
    select 1 from public.academyos_alumni_consent_events h
    where h.workspace_id=p_workspace and h.campus_id=p_campus
      and h.contact_key=sha256(convert_to(lower(btrim(p_data->>'email')),'UTF8'))
  )) then
    raise exception using errcode='42501',message='Only graduates can change their alumni preferences.';
  end if;
  if p_archive then
    update public.academyos_alumni_people set archived_at=clock_timestamp(),revision=revision+1,
      updated_by=p_actor,updated_at=clock_timestamp()
    where id=p_id and workspace_id=p_workspace and campus_id=p_campus and revision=p_expected and archived_at is null;
  elsif p_expected=0 then
    insert into public.academyos_alumni_people(id,workspace_id,campus_id,name,batch,email,phone,occupation,organisation,city,updated_by)
    values(p_id,p_workspace,p_campus,btrim(p_data->>'name'),(p_data->>'batch')::integer,lower(btrim(p_data->>'email')),
      btrim(p_data->>'phone'),btrim(p_data->>'occupation'),btrim(p_data->>'organisation'),btrim(p_data->>'city'),p_actor)
    on conflict(id) do nothing;
  else
    update public.academyos_alumni_people set name=btrim(p_data->>'name'),batch=(p_data->>'batch')::integer,
      -- Do not overwrite hidden legacy contact fields when editing directory details.
      email=coalesce(nullif(lower(btrim(p_data->>'email')),''),email),
      phone=coalesce(nullif(btrim(p_data->>'phone'),''),phone),occupation=btrim(p_data->>'occupation'),
      organisation=btrim(p_data->>'organisation'),city=btrim(p_data->>'city'),revision=revision+1,
      updated_by=p_actor,updated_at=clock_timestamp()
    where id=p_id and workspace_id=p_workspace and campus_id=p_campus and revision=p_expected and archived_at is null;
  end if;
  if not found then raise exception using errcode='40001',message='Refresh the alumni record and try again.'; end if;
end;
$$;

create or replace function public.academyos_read_alumni_mentoring(
  p_workspace uuid,p_revision integer,p_actor uuid,p_member text,p_campus text,p_status text,p_page integer
) returns jsonb language plpgsql security definer set search_path=''
as $$
declare
  request_list jsonb;
  has_more boolean;
  counts jsonb;
begin
  perform public.academyos_require_alumni_campus(p_workspace,p_revision,p_actor,p_member,p_campus);
  if p_status is null or p_status not in ('all','requested','matched','in_progress','completed','cancelled')
    or p_page is null or p_page not between 0 and 100000 then
    raise exception using errcode='22023',message='Choose a valid status and page.';
  end if;

  with page as (
    select r.id,r.requester,r.topic,r.details,r.status,r.revision,r.updated_at as "updatedAt",
      case when a.id is null then null
        when a.archived_at is not null or not exists (
          select 1 from public.academyos_alumni_consents ac where ac.person_id=a.id and ac.opted_in
        ) then jsonb_build_object('id',a.id,'name','Former mentor','archived',true)
        else jsonb_build_object('id',a.id,'name',a.name,'batch',a.batch,
          'occupation',a.occupation,'archived',false) end as mentor
    from public.academyos_alumni_mentoring_requests r
    left join public.academyos_alumni_people a
      on (a.workspace_id,a.campus_id,a.id)=(r.workspace_id,r.campus_id,r.mentor_id)
    where r.workspace_id=p_workspace and r.campus_id=p_campus and (p_status='all' or r.status=p_status)
    order by r.updated_at desc,r.id limit 25 offset p_page*24
  ), ranked as (
    select page.*,row_number() over(order by "updatedAt" desc,id) as position from page
  )
  select coalesce(jsonb_agg(to_jsonb(ranked)-'position' order by position) filter(where position<=24),'[]'),count(*)>24
  into request_list,has_more from ranked;

  select jsonb_build_object(
    'waiting',count(*) filter(where status='requested'),
    'active',count(*) filter(where status in ('matched','in_progress'))
  ) into counts from public.academyos_alumni_mentoring_requests
    where workspace_id=p_workspace and campus_id=p_campus;

  return jsonb_build_object('requests',request_list,'counts',counts,'hasMore',has_more);
end;
$$;

create or replace function public.academyos_find_alumni_mentors(
  p_workspace uuid,p_revision integer,p_actor uuid,p_member text,p_campus text,p_query text,p_page integer
) returns jsonb language plpgsql security definer set search_path=''
as $$
declare result jsonb;
begin
  perform public.academyos_require_alumni_campus(p_workspace,p_revision,p_actor,p_member,p_campus);
  if p_query is null or length(p_query)>100 or p_page is null or p_page not between 0 and 100000 then
    raise exception using errcode='22023',message='Choose a valid search and page.';
  end if;
  with page as (
    select id,name,batch,occupation from public.academyos_alumni_people a
    where workspace_id=p_workspace and campus_id=p_campus and archived_at is null
      and exists (select 1 from public.academyos_alumni_consents ac where ac.person_id=a.id and ac.opted_in)
      and (p_query='' or strpos(lower(name),lower(p_query))>0 or batch::text=p_query
        or strpos(lower(occupation),lower(p_query))>0)
    order by lower(name),id limit 13 offset p_page*12
  ), ranked as (
    select page.*,row_number() over(order by lower(name),id) as position from page
  )
  select jsonb_build_object('mentors',
    coalesce(jsonb_agg(to_jsonb(ranked)-'position' order by position) filter(where position<=12),'[]'),
    'hasMore',count(*)>12)
  into result from ranked;
  return result;
end;
$$;

create or replace function public.academyos_save_alumni_mentoring(
  p_workspace uuid,p_revision integer,p_actor uuid,p_member text,p_campus text,
  p_id uuid,p_expected integer,p_requester text,p_topic text,p_details text,p_status text,p_mentor uuid
) returns void language plpgsql security definer set search_path=''
as $$
declare request public.academyos_alumni_mentoring_requests;
begin
  perform public.academyos_require_alumni_campus(p_workspace,p_revision,p_actor,p_member,p_campus);
  if p_id is null or p_expected is null or p_expected not between 0 and 2147483646
    or p_requester is null or p_topic is null or p_details is null
    or length(btrim(p_requester)) not between 1 and 120 or length(btrim(p_topic)) not between 1 and 160
    or p_requester ~ '[[:cntrl:]]' or p_topic ~ '[[:cntrl:]]' or length(p_details)>1000
    or p_status is null or p_status not in ('requested','matched','in_progress','completed','cancelled')
    or (p_status='requested' and p_mentor is not null)
    or (p_status in ('matched','in_progress','completed') and p_mentor is null) then
    raise exception using errcode='22023',message='Check the mentoring details and select a mentor for this status.';
  end if;

  select * into request from public.academyos_alumni_mentoring_requests
    where id=p_id and workspace_id=p_workspace and campus_id=p_campus for update;
  if found and request.revision=p_expected+1 and request.updated_by=p_actor
    and request.requester=btrim(p_requester) and request.topic=btrim(p_topic)
    and request.details=p_details and request.status=p_status and request.mentor_id is not distinct from p_mentor then
    return;
  end if;
  if (request.id is null and p_expected<>0) or (request.id is not null and request.revision<>p_expected) then
    raise exception using errcode='40001',message='This mentoring request changed. Refresh and try again.';
  end if;

  if p_mentor is not null then
    -- Serialize selection with archiving and keep recorded matches visible in history.
    perform 1 from public.academyos_alumni_people a
      where a.id=p_mentor and a.workspace_id=p_workspace and a.campus_id=p_campus
        and ((a.archived_at is null and exists (
          select 1 from public.academyos_alumni_consents ac where ac.person_id=a.id and ac.opted_in
        )) or (request.mentor_id=p_mentor and p_status in ('completed','cancelled')))
      for share;
    if not found then
      raise exception using errcode='22023',message='Choose an alumnus who opted in at this campus.';
    end if;
  end if;

  if p_expected=0 then
    insert into public.academyos_alumni_mentoring_requests(
      id,workspace_id,campus_id,requester,topic,details,status,mentor_id,updated_by
    ) values(p_id,p_workspace,p_campus,btrim(p_requester),btrim(p_topic),p_details,p_status,p_mentor,p_actor)
    on conflict(id) do nothing;
    if not found then
      raise exception using errcode='40001',message='This mentoring request changed. Refresh and try again.';
    end if;
  else
    update public.academyos_alumni_mentoring_requests set
      requester=btrim(p_requester),topic=btrim(p_topic),details=p_details,status=p_status,mentor_id=p_mentor,
      updated_by=p_actor,updated_at=clock_timestamp(),revision=revision+1
    where id=p_id and workspace_id=p_workspace and campus_id=p_campus;
  end if;
end;
$$;

notify pgrst,'reload schema';
commit;
