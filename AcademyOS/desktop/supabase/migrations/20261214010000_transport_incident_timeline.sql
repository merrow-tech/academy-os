begin;

alter table public.academyos_transport_incidents add column if not exists occurred_at timestamptz
 check(occurred_at is null or occurred_at<=reported_at);

-- Replace the existing functions in place to retain their service-only permissions.
create or replace function public.academyos_read_transport_incidents(
 p_workspace uuid,p_revision integer,p_actor uuid,p_member text,p_audience text,p_view text,p_trip uuid,p_filter text,p_page integer
) returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
 school jsonb;
 campus_ids text[];
 topics jsonb;
 records jsonb;
 has_more boolean;
 outstanding bigint;
 urgent bigint;
 latest jsonb;
begin
 select configuration into school from public.academyos_workspaces where id=p_workspace and revision=p_revision;
 if not found then raise exception using errcode='40001',message='School setup changed. Reload transport incidents.'; end if;
 if p_actor is null or p_member is null or p_view is null or p_view not in ('trip','inbox','banner')
    or p_audience is null or p_audience not in ('transport','director','principal')
    or (p_view='trip')<>(p_audience='transport') or (p_view='trip')<>(p_trip is not null)
    or p_filter is null or p_filter not in ('outstanding','all') or p_page is null or p_page not between 0 and 10000 then
  raise exception using errcode='22023',message='Choose a valid incident view.';
 end if;
 if p_audience<>'transport' and public.academyos_approval_member(
  p_workspace,school,p_actor,initcap(p_audience),p_member) is null then
  raise exception using errcode='42501',message='Your role cannot review these incidents.';
 end if;
 select coalesce(array_agg(c),array[]::text[]) into campus_ids
  from public.academyos_approval_campuses(school,p_member) c;
 if p_view='trip' and not exists(select 1 from public.academyos_transport_trips
  where workspace_id=p_workspace and id=p_trip and campus_id=any(campus_ids)) then
  raise exception using errcode='42501',message='Choose a trip at a campus assigned to you.';
 end if;

 if p_view='banner' then
  select count(*),count(*) filter(where i.severity='urgent') into outstanding,urgent
  from public.academyos_transport_incidents i
  where i.workspace_id=p_workspace and i.acknowledged_at is null and (p_audience='director' or i.campus_id=any(campus_ids));
  select jsonb_build_object('title',i.title,'routeName',i.route_name,'severity',i.severity,
    'reportedAt',i.reported_at,'location',i.location) into latest
  from public.academyos_transport_incidents i
  where i.workspace_id=p_workspace and i.acknowledged_at is null and (p_audience='director' or i.campus_id=any(campus_ids))
  order by (i.severity='urgent') desc,i.reported_at desc,i.id limit 1;
  if p_audience='director' then
   topics:=jsonb_build_array('transport-incidents:'||p_workspace::text);
  else
   select coalesce(jsonb_agg('transport-incidents:'||p_workspace::text||':'||c order by c),'[]') into topics from unnest(campus_ids) c;
  end if;
  return jsonb_build_object('outstanding',outstanding,'urgent',urgent,'topics',topics,'latest',latest);
 end if;

 with visible as (
  select i.*,t.direction,t.service_on,t.started_at,t.completed_at
  from public.academyos_transport_incidents i
  join public.academyos_transport_trips t on t.workspace_id=i.workspace_id and t.id=i.trip_id
  where i.workspace_id=p_workspace
   and (p_audience='director' or i.campus_id=any(campus_ids))
   and (p_trip is null or i.trip_id=p_trip)
   and (p_view='trip' or p_filter='all' or i.acknowledged_at is null)
  order by (i.acknowledged_at is null) desc,(i.severity='urgent') desc,i.reported_at desc,i.id
  limit 21 offset p_page::bigint*20
 ), numbered as (
  select *,row_number() over(order by (acknowledged_at is null) desc,(severity='urgent') desc,reported_at desc,id) n from visible
 )
 select coalesce(jsonb_agg(jsonb_build_object('id',id,'title',title,'details',details,'location',location,'kind',kind,'severity',severity,
  'routeName',route_name,'routeCode',route_code,'campusName',campus_name,'direction',direction,'serviceOn',service_on,
  'tripStartedAt',started_at,'tripCompletedAt',completed_at,'occurredAt',occurred_at,
  'reportedAt',reported_at,'reportedBy',(
    select nullif(btrim(i.name),'') from public.academyos_invitations i
     where i.workspace_id=p_workspace and i.user_id=numbered.reported_by and i.status='accepted'
     order by i.accepted_at desc,i.id limit 1),
  'acknowledgedAt',acknowledged_at,'acknowledgedBy',(
    select nullif(btrim(i.name),'') from public.academyos_invitations i
     where i.workspace_id=p_workspace and i.user_id=numbered.acknowledged_by and i.status='accepted'
     order by i.accepted_at desc,i.id limit 1)) order by n) filter(where n<=20),'[]'),count(*)>20
  into records,has_more from numbered;
 return jsonb_build_object('records',records,'hasMore',has_more,'supportsIncidentTime',true);
end;
$$;

create or replace function public.academyos_write_transport_incident(
 p_workspace uuid,p_revision integer,p_actor uuid,p_member text,p_audience text,p_action text,p_id uuid,p_trip uuid,p_values jsonb
) returns void language plpgsql security invoker set search_path='' as $$
declare
 school jsonb;
 route public.academyos_transport_routes;
 trip public.academyos_transport_trips;
 incident public.academyos_transport_incidents;
 campus_label text;
 local_time timestamp;
 occurred timestamptz;
 zone text;
begin
 select configuration into school from public.academyos_workspaces where id=p_workspace and revision=p_revision for no key update;
 if not found then raise exception using errcode='40001',message='School setup changed. Reload transport incidents.'; end if;
 if p_actor is null or p_member is null or p_audience is null or p_action is null
    or not ((p_action='report' and p_audience='transport') or (p_action='acknowledge' and p_audience in ('director','principal'))) then
  raise exception using errcode='42501',message='Your role cannot perform this incident action.';
 end if;

 if p_action='report' then
  select * into trip from public.academyos_transport_trips where workspace_id=p_workspace and id=p_trip;
  if not found or trip.campus_id not in (select public.academyos_approval_campuses(school,p_member)) then
   raise exception using errcode='42501',message='Choose a trip at a campus assigned to you.';
  end if;
  select * into route from public.academyos_transport_routes where workspace_id=p_workspace and id=trip.route_id;
  select coalesce(nullif(c->>'name',''),trip.campus_id) into campus_label from jsonb_array_elements(school->'campuses') c
   where c->>'id'=trip.campus_id;
  -- Omitted times stay unknown, including on pre-migration reports.
  if nullif(p_values->>'occurredAt','') is not null then
   zone:=coalesce(nullif(school#>>'{school,timezone}',''),'UTC');
   if (p_values->>'occurredAt') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]$' then
    raise exception using errcode='22023',message='Enter an incident date and time in school time.';
   end if;
   local_time:=(p_values->>'occurredAt')::timestamp;
   occurred:=local_time at time zone zone;
   if (occurred at time zone zone)<>local_time or occurred>now() or local_time::date<trip.service_on
      or occurred>coalesce(trip.completed_at,now()) then
    raise exception using errcode='22023',message='Use a valid school time from the trip date up to the end of the trip or now.';
   end if;
  end if;
  insert into public.academyos_transport_incidents(id,workspace_id,campus_id,route_id,trip_id,title,details,location,
   kind,severity,route_name,route_code,campus_name,reported_by,occurred_at)
  values(p_id,p_workspace,trip.campus_id,route.id,trip.id,p_values->>'title',p_values->>'details',p_values->>'location',
   p_values->>'kind',p_values->>'severity',route.name,route.code,campus_label,p_actor,occurred)
  on conflict(id) do nothing;
  if not found and not exists(select 1 from public.academyos_transport_incidents i
    where i.id=p_id and i.workspace_id=p_workspace and i.trip_id=p_trip and i.reported_by=p_actor and i.occurred_at is not distinct from occurred
     and (i.title,i.details,i.location,i.kind,i.severity)=(p_values->>'title',p_values->>'details',p_values->>'location',
      p_values->>'kind',p_values->>'severity')) then raise unique_violation; end if;
  return;
 end if;

 select * into incident from public.academyos_transport_incidents where workspace_id=p_workspace and id=p_id;
 if not found or public.academyos_approval_member(p_workspace,school,p_actor,initcap(p_audience),p_member) is null
    or (p_audience='principal' and incident.campus_id not in (select public.academyos_approval_campuses(school,p_member))) then
  raise exception using errcode='42501',message='Your role cannot acknowledge this incident.';
 end if;
 update public.academyos_transport_incidents set acknowledged_at=clock_timestamp(),acknowledged_by=p_actor
  where workspace_id=p_workspace and id=p_id and acknowledged_at is null;
end;
$$;

notify pgrst,'reload schema';
commit;
