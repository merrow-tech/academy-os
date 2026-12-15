begin;

-- Birth dates are private register data, never part of the general workspace response.
create table public.academyos_student_birth_dates (
 workspace_id uuid not null references public.academyos_workspaces(id) on delete cascade,
 student_id text not null,
 birth_date date not null,
 primary key(workspace_id,student_id)
);

-- Proposals are immutable. A decision changes only the review fields. Keep both
-- identities and the source references even after a duplicate leaves the roster.
create table public.academyos_student_corrections (
 id uuid primary key default gen_random_uuid(),
 workspace_id uuid not null references public.academyos_workspaces(id) on delete cascade,
 campus_id text not null,
 student_id text not null,
 duplicate_id text,
 kind text not null check(kind in ('correct','merge')),
 prior jsonb not null,
 proposed jsonb not null,
 duplicate jsonb,
 source_refs jsonb not null,
 reason text not null check(length(btrim(reason)) between 1 and 500),
 requested_at timestamptz not null default clock_timestamp(),
 requested_by uuid not null,
 requested_member text not null,
 requester_name text not null,
 status text not null default 'pending' check(status in ('pending','approved','declined')),
 reviewed_at timestamptz,
 reviewed_by uuid,
 reviewed_member text,
 reviewer_name text,
 comment text,
 check ((kind='merge')=(duplicate_id is not null) and (kind='merge')=(duplicate is not null)),
 check (duplicate_id<>student_id and reviewed_by<>requested_by and reviewed_member<>requested_member),
 check ((status='pending')=(reviewed_at is null)),
 check (status<>'approved' or reviewed_by is not null)
);
create index academyos_corrections_history on public.academyos_student_corrections(workspace_id,campus_id,status,requested_at desc);
create index academyos_corrections_student on public.academyos_student_corrections(workspace_id,student_id);
create unique index academyos_merged_student_source on public.academyos_student_corrections(workspace_id,duplicate_id)
 where status='approved' and duplicate_id is not null;

-- Notify open register pages without publishing student data or feeding read-audit events back into polling.
select public.academyos_attach_change_feed('academyos_student_corrections');

create table public.academyos_student_correction_events (
 id bigint generated always as identity primary key,
 workspace_id uuid not null references public.academyos_workspaces(id) on delete cascade,
 request_id uuid references public.academyos_student_corrections(id) on delete cascade,
 student_id text,
 duplicate_id text,
 actor_id uuid,
 member_id text,
 action text not null check(action in ('read','correct','merge','approve','decline','close')),
 occurred_at timestamptz not null default clock_timestamp(),
 exposed_requests uuid[]
);
create index academyos_corrections_audit on public.academyos_student_correction_events(workspace_id,student_id,occurred_at desc);
create index academyos_corrections_audit_request on public.academyos_student_correction_events(request_id);

alter table public.academyos_student_birth_dates enable row level security;
alter table public.academyos_student_corrections enable row level security;
alter table public.academyos_student_correction_events enable row level security;
revoke all on public.academyos_student_birth_dates, public.academyos_student_corrections,
 public.academyos_student_correction_events from public,anon,authenticated,service_role;

create function public.academyos_register_identity(w uuid,config jsonb,campuses text[],sid text)
returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('id',r.student_id,'name',r.student_name,'admissionNo',r.admission_no,
   'className',r.class_name,'grade',r.grade,'campusId',r.campus_id,'campus',r.campus_name,
   'srNumber',n.sr_number,'birthDate',b.birth_date)
 from public.academyos_student_register_roster(config,campuses,array[sid]) r
 left join public.academyos_student_sr_numbers n on n.workspace_id=w and n.student_id=r.student_id
 left join public.academyos_student_birth_dates b on b.workspace_id=w and b.student_id=r.student_id;
$$;

-- Revalidate live links at decision time. Only keys and revisions are retained here,
-- never document contents or private identifier values.
create function public.academyos_correction_refs(w uuid,config jsonb,sid text,dup text)
returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object(
  'students',(select jsonb_agg(s order by s->>'id') from jsonb_array_elements(config->'students') s where s->>'id' in(sid,dup)),
  'classes',(select jsonb_agg(jsonb_build_array(c->>'id',c->>'campusId',c->'studentIds' ? sid,c->'studentIds' ? dup,
    coalesce(c->'rteStudentIds' ? sid,false),coalesce(c->'rteStudentIds' ? dup,false)) order by c->>'id')
    from jsonb_array_elements(config->'classes') c where c->'studentIds' ? sid or c->'studentIds' ? dup),
  'year',config#>>'{academic,name}',
  'admission',(select revision from public.academyos_admissions where workspace_id=w and id::text=sid and stage='admitted')
 ) || case when dup is null then '{}'::jsonb else jsonb_build_object(
  'documents',(select jsonb_agg(jsonb_build_array(d.student_id,d.id,d.revision) order by d.id)
    from public.academyos_student_documents d where d.workspace_id=w and d.student_id in(sid,dup)),
  'identifiers',(select jsonb_agg(jsonb_build_array(i.student_id,i.revision) order by i.student_id,i.revision)
    from public.academyos_student_identifiers i where i.workspace_id=w and i.student_id in(sid,dup)),
  'siblings',(select jsonb_agg(jsonb_build_array(first_student,second_student) order by first_student,second_student)
    from public.academyos_student_siblings where workspace_id=w and dup in(first_student,second_student))
 ) end;
$$;

-- A merge keeps the primary class and family permissions. Require staff to resolve
-- competing active responsibilities before a source can leave the register.
create function public.academyos_check_student_merge(w uuid,config jsonb,campuses text[],keeper jsonb,other jsonb)
returns void language plpgsql set search_path='' as $$
declare
 sid text:=keeper->>'id';
 dup text:=other->>'id';
 today date:=public.academyos_transfer_today(config);
begin
 if keeper->>'campusId'<>other->>'campusId' or keeper->>'grade'<>other->>'grade' or nullif(btrim(keeper->>'grade'),'') is null or nullif(btrim(other->>'grade'),'') is null
    or (keeper->>'className' is null and other->>'className' is not null)
    or exists(select 1 from jsonb_array_elements(config->'campuses') c where c->'studentIds' ? dup
      and c->>'id'<>other->>'campusId')
    or exists(select 1 from jsonb_array_elements(config->'classes') c where c->'studentIds' ? dup
      and c->>'campusId' is distinct from other->>'campusId')
    or exists(select 1 from jsonb_array_elements(config->'classes') c where c->'rteStudentIds' ? sid)
       <> exists(select 1 from jsonb_array_elements(config->'classes') c where c->'rteStudentIds' ? dup) then
  raise exception using errcode='40001',message='Keep the enrolled record. Both records must have the same campus, grade and seat category.';
 end if;
 if exists(select 1 from public.academyos_admissions where workspace_id=w and id::text=dup and stage='admitted')
    or exists(select 1 from public.academyos_student_corrections where workspace_id=w and student_id=dup and status='approved' and kind='merge') then
  raise exception using errcode='40001',message='Keep the record linked to Admissions or an earlier merge.';
 end if;
 if exists(select 1 from public.academyos_family_links where workspace_id=w and student_id=dup and revoked_at is null) then
  raise exception using errcode='40001',message='Keep the record with family access or resolve its active invitations and links first.';
 end if;
 if exists(select 1 from public.academyos_student_transfers where workspace_id=w and student_id in(sid,dup)
     and applied_at is null and cancelled_at is null) then
  raise exception using errcode='40001',message='Complete or cancel pending transfers for these students first.';
 end if;
 if (keeper->>'srNumber' is not null and other->>'srNumber' is not null)
    or (keeper->>'birthDate'<>other->>'birthDate')
    or exists(select 1 from public.academyos_student_identifiers a join public.academyos_student_identifiers b
      on b.workspace_id=a.workspace_id and b.kind=a.kind and lower(b.exam_session)=lower(a.exam_session)
      where a.workspace_id=w and a.student_id=sid and b.student_id=dup)
    or exists(select 1 from public.academyos_student_documents a join public.academyos_student_documents b
      on b.workspace_id=a.workspace_id and b.kind=a.kind where a.workspace_id=w and a.student_id=sid and b.student_id=dup) then
  raise exception using errcode='40001',message='The records have conflicting birth dates, SR numbers, identifiers or document histories. Resolve the conflict first.';
 end if;
 if exists(
   select 1 from (select case when first_student=dup then second_student else first_student end peer
    from public.academyos_student_siblings where workspace_id=w and dup in(first_student,second_student)) links
   where peer=sid or not exists(select 1 from public.academyos_student_register_roster(config,campuses,array[peer]))
 ) then
  raise exception using errcode='40001',message='Check sibling links first. Siblings cannot be merged and linked siblings must be in scope.';
 end if;
 if exists(select 1 from public.academyos_library_loans where workspace_id=w and student_id=dup and returned_at is null)
 or exists(select 1 from public.academyos_department_asset_loans where workspace_id=w and borrower_kind='student' and borrower_id=dup and returned_at is null)
 or exists(select 1 from public.academyos_hostel_assignments where workspace_id=w and student_id=dup and released_at is null)
 or exists(select 1 from public.academyos_transport_allocations where workspace_id=w and student_id=dup)
 or exists(select 1 from public.academyos_pickup_permissions where workspace_id=w and student_id=dup and revoked_at is null and (expires_on is null or expires_on>=today))
 or exists(select 1 from public.academyos_certificates where workspace_id=w and student_id=dup and status in ('requested','approved'))
 or exists(select 1 from public.academyos_ptm_slots where workspace_id=w and student_id=dup and school_date>=today and closed_at is null)
 or exists(select 1 from public.academyos_student_leave_requests where workspace_id=w and student_id=dup and ends_on>=today and status in ('pending','approved'))
 or exists(select 1 from public.academyos_sports_team_members where workspace_id=w and student_id=dup and removed_at is null)
 or exists(select 1 from public.academyos_arts_ensemble_members where workspace_id=w and student_id=dup and removed_at is null)
 or exists(select 1 from public.academyos_custom_department_group_members m join public.academyos_custom_department_records r
    on r.id=m.group_id where r.workspace_id=w and m.student_id=dup)
 or exists(select 1 from public.academyos_care_alerts where workspace_id=w and student_id=dup and withdrawn_at is null)
 or exists(select 1 from public.academyos_health_profiles where workspace_id=w and student_id=dup)
 or exists(select 1 from public.academyos_counselling_cases where workspace_id=w and student_id=dup) then
  raise exception using errcode='40001',message='The duplicate has linked school records that cannot move safely. Keep that record or ask the responsible team to review it.';
 end if;
end;
$$;

create function public.academyos_merge_register_records(w uuid,config jsonb,sid text,dup text)
returns jsonb language plpgsql set search_path='' as $$
declare
 result jsonb;
begin
 -- Storage keys use the document UUID. Moving all versions together keeps the file and audit chain intact.
 update public.academyos_student_documents set student_id=sid where workspace_id=w and student_id=dup;
 update public.academyos_student_identifiers set student_id=sid where workspace_id=w and student_id=dup;
 update public.academyos_student_sr_numbers set student_id=sid where workspace_id=w and student_id=dup;
 update public.academyos_student_birth_dates set student_id=sid where workspace_id=w and student_id=dup
   and not exists(select 1 from public.academyos_student_birth_dates where workspace_id=w and student_id=sid);
 with moved as (
   delete from public.academyos_student_siblings where workspace_id=w and dup in(first_student,second_student)
   returning case when first_student=dup then second_student else first_student end peer
 )
 insert into public.academyos_student_siblings(workspace_id,first_student,second_student)
 select w,least(sid collate "C",peer collate "C"),greatest(sid collate "C",peer collate "C") from moved on conflict do nothing;

 -- Close the old placement through the normal enrolment trigger. Historical records,
 -- issued reports and attendance deliberately retain their original student IDs.
 select config||jsonb_build_object(
  'students',(select jsonb_agg(s order by n) from jsonb_array_elements(config->'students') with ordinality t(s,n) where s->>'id'<>dup),
  'campuses',(select jsonb_agg(case when c->'studentIds' ? dup then jsonb_set(c,'{studentIds}',(c->'studentIds')-dup)
     else c end order by n) from jsonb_array_elements(config->'campuses') with ordinality t(c,n))
 ) into result;
 if config ? 'classes' then
  select jsonb_set(result,'{classes}',coalesce(jsonb_agg(
    c || case when c->'studentIds' ? dup then jsonb_build_object('studentIds',(c->'studentIds')-dup) else '{}'::jsonb end
      || case when c->'rteStudentIds' ? dup then jsonb_build_object('rteStudentIds',(c->'rteStudentIds')-dup) else '{}'::jsonb end
    order by n),'[]')) into result from jsonb_array_elements(config->'classes') with ordinality t(c,n);
 end if;
 return result;
end;
$$;

create function public.academyos_student_corrections(
 p_workspace uuid,p_revision integer,p_actor uuid,p_member text,p_action text,p_payload jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 config jsonb;
 campuses text[];
 sid text:=p_payload->>'studentId';
 dup text;
 who text;
 reason_text text:=btrim(p_payload->>'reason');
 note text:=nullif(btrim(p_payload->>'comment'),'');
 new_name text:=btrim(p_payload->>'name');
 new_number text:=btrim(p_payload->>'admissionNo');
 dob date;
 person jsonb;
 other jsonb;
 proposed_identity jsonb;
 refs jsonb;
 item public.academyos_student_corrections;
 requests jsonb;
 exposed uuid[];
 changes_config boolean:=false;
begin
 -- Serialize decisions with transfers, new enrolments and other register writes.
 if p_action<>'read' then
  perform 1 from public.academyos_workspaces where id=p_workspace for update;
 end if;
 config:=public.academyos_student_register_scope(p_workspace,p_revision,p_actor,p_member);
 campuses:=array(select public.academyos_approval_campuses(config,p_member));
 select coalesce(nullif(btrim(m->>'name'),''),p_member) into who
  from jsonb_array_elements(config->'members') m where m->>'id'=p_member;

 if p_action='read' then
  if sid is not null then
   person:=public.academyos_register_identity(p_workspace,config,campuses,sid);
   if person is null then raise exception using errcode='42501',message='Choose an enrolled student at an assigned campus.'; end if;
  end if;
  -- Require access to the original campus and the students' current placements.
  -- Follow approved aliases so the primary record still includes earlier requests.
  with roster as materialized (
    select student_id from public.academyos_student_register_roster(config,campuses)
  ), visible as (
   select r.* from public.academyos_student_corrections r
   left join public.academyos_student_corrections a on a.workspace_id=r.workspace_id and a.duplicate_id=r.student_id and a.status='approved'
   left join public.academyos_student_corrections b on b.workspace_id=r.workspace_id and b.duplicate_id=r.duplicate_id and b.status='approved'
   where r.workspace_id=p_workspace and r.campus_id=any(campuses)
    and (sid is null or sid in(r.student_id,r.duplicate_id,a.student_id,b.student_id))
    and (a.id is null or a.campus_id=any(campuses)) and (b.id is null or b.campus_id=any(campuses))
    and exists(select 1 from roster where student_id=coalesce(a.student_id,r.student_id))
    and (r.duplicate_id is null or exists(select 1 from roster where student_id=coalesce(b.student_id,r.duplicate_id)))
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',r.id,'kind',r.kind,'status',r.status,'before',r.prior,'after',r.proposed,'duplicate',r.duplicate,
    'linked',case when r.kind='merge' then jsonb_build_object(
     'documents',(select count(*) from jsonb_array_elements(nullif(r.source_refs->'documents','null'::jsonb)) d where d->>0=r.duplicate_id),
     'identifiers',(select count(*) from jsonb_array_elements(nullif(r.source_refs->'identifiers','null'::jsonb)) i where i->>0=r.duplicate_id),
     'siblings',coalesce(jsonb_array_length(nullif(r.source_refs->'siblings','null'::jsonb)),0)) end,
    'reason',r.reason,'requestedAt',r.requested_at,'requestedBy',r.requester_name,
    'canReview',r.status='pending' and r.requested_by<>p_actor and r.requested_member<>p_member,
    'reviewedAt',r.reviewed_at,'reviewedBy',r.reviewer_name,'comment',r.comment
   ) order by coalesce(r.reviewed_at,r.requested_at) desc,r.id),'[]'),array_agg(r.id)
  into requests,exposed from visible r;
  insert into public.academyos_student_correction_events(workspace_id,student_id,actor_id,member_id,action,exposed_requests)
   values(p_workspace,sid,p_actor,p_member,'read',exposed);
  return jsonb_build_object('revision',p_revision,'timezone',coalesce(config#>>'{school,timezone}','UTC'),
    'student',person,'requests',requests);
 end if;

 if p_action in ('approve','decline') then
  select * into item from public.academyos_student_corrections
   where workspace_id=p_workspace and id=(p_payload->>'requestId')::uuid and campus_id=any(campuses) for update;
  if not found then raise exception using errcode='42501',message='This request is unavailable at your assigned campuses.'; end if;
  if item.status<>'pending' then raise exception using errcode='40001',message='This request has already been reviewed.'; end if;
  if item.requested_by=p_actor or item.requested_member=p_member then
   raise exception using errcode='42501',message='Another Admissions or Front Office staff member must review your request.';
  end if;
  if (p_action='decline' and note is null) or length(note)>500 or note ~ '[[:cntrl:]]' then
   raise exception using errcode='22023',message='Explain a decline in up to 500 characters.';
  end if;
  sid:=item.student_id;
  dup:=item.duplicate_id;
 elsif p_action in ('correct','merge') then
  if reason_text is null or length(reason_text) not between 1 and 500 or reason_text ~ '[[:cntrl:]]' then
   raise exception using errcode='22023',message='Give a reason in up to 500 characters.';
  end if;
  if p_action='merge' then
   dup:=p_payload->>'duplicateId';
   if dup is null or dup=sid then raise exception using errcode='22023',message='Choose two different student records.'; end if;
  end if;
 else
  raise exception using errcode='22023',message='Choose a valid register action.';
 end if;

 person:=public.academyos_register_identity(p_workspace,config,campuses,sid);
 if dup is not null then other:=public.academyos_register_identity(p_workspace,config,campuses,dup); end if;
 if person is null or (dup is not null and other is null) then
  raise exception using errcode='42501',message='All students must be enrolled at your assigned campuses.';
 end if;
 if p_action in ('correct','merge') and exists(
  select 1 from public.academyos_student_corrections r where r.workspace_id=p_workspace and r.status='pending'
    and (r.student_id in(sid,dup) or r.duplicate_id in(sid,dup))) then
  raise exception using errcode='40001',message='A student already has a pending request. Review it first.';
 end if;
 if p_action<>'decline' then
  if p_action='approve' then
   begin
    perform public.academyos_student_register_scope(p_workspace,p_revision,item.requested_by,item.requested_member);
    if not exists(select 1 from public.academyos_approval_campuses(config,item.requested_member) c where c=item.campus_id) then
     raise insufficient_privilege;
    end if;
   exception when insufficient_privilege then
    raise exception using errcode='40001',message='The requester no longer has access. Decline this request and submit a new one.';
   end;
  end if;
  refs:=public.academyos_correction_refs(p_workspace,config,sid,dup);
  if p_action='approve' and (item.prior is distinct from person or item.duplicate is distinct from other
      or item.source_refs is distinct from refs) then
   raise exception using errcode='40001',message='Student records changed. Decline the outdated request and prepare a fresh one.';
  end if;
  if dup is null then
   if p_action='approve' then
    proposed_identity:=item.proposed;
    new_name:=item.proposed->>'name';
    new_number:=item.proposed->>'admissionNo';
   else
    proposed_identity:=person||jsonb_build_object('name',new_name,'admissionNo',new_number,'birthDate',p_payload->>'birthDate');
   end if;
   if new_name is null or length(new_name) not between 2 and 120 or new_name ~ '[[:cntrl:]]'
      or new_number is null or length(new_number) not between 1 and 64 or new_number ~ '[[:cntrl:]]'
      or not (p_action='approve' or p_payload ? 'birthDate') then
    raise exception using errcode='22023',message='Check the student name, admission number and birth date.';
   end if;
   begin
    dob:=(proposed_identity->>'birthDate')::date;
    if dob is not null and (dob::text<>proposed_identity->>'birthDate' or dob>public.academyos_transfer_today(config)
        or dob<date '0001-01-01' or not isfinite(dob)) then raise invalid_datetime_format; end if;
   exception when invalid_datetime_format or datetime_field_overflow then
    raise exception using errcode='22023',message='Choose a valid birth date that is not in the future.';
   end;
   if proposed_identity=person then raise exception using errcode='22023',message='Change a detail before requesting correction.'; end if;
   if exists(select 1 from jsonb_array_elements(config->'students') s
     where s->>'id'<>sid and lower(btrim(s->>'admissionNo'))=lower(new_number)) or
     exists(select 1 from public.academyos_admissions where workspace_id=p_workspace and id::text<>sid
       and lower(btrim(admission_number))=lower(new_number)) then
    raise exception using errcode='40001',message='The admission number is already in use at this school.';
   end if;
  else
   perform public.academyos_check_student_merge(p_workspace,config,campuses,person,other);
   proposed_identity:=person||jsonb_build_object('birthDate',coalesce(person->>'birthDate',other->>'birthDate'),
     'srNumber',coalesce(person->>'srNumber',other->>'srNumber'));
  end if;
 end if;

 if p_action in ('correct','merge') then
  insert into public.academyos_student_corrections(workspace_id,campus_id,student_id,duplicate_id,kind,
    prior,proposed,duplicate,source_refs,reason,requested_by,requested_member,requester_name)
  values(p_workspace,person->>'campusId',sid,dup,p_action,person,proposed_identity,other,refs,reason_text,p_actor,p_member,who)
  returning * into item;
 else
  if p_action='approve' then
   if dup is not null then
    config:=public.academyos_merge_register_records(p_workspace,config,sid,dup);
   else
    select jsonb_set(config,'{students}',jsonb_agg(
     case when s->>'id'=sid then s||jsonb_build_object('name',new_name,'admissionNo',new_number)
       else s end order by n)) into config
    from jsonb_array_elements(config->'students') with ordinality t(s,n);
    if dob is null then
     delete from public.academyos_student_birth_dates where workspace_id=p_workspace and student_id=sid;
    else
     insert into public.academyos_student_birth_dates values(p_workspace,sid,dob)
     on conflict(workspace_id,student_id) do update set birth_date=excluded.birth_date;
    end if;
    update public.academyos_admissions set student_name=new_name,admission_number=new_number,revision=revision+1
      where workspace_id=p_workspace and id::text=sid and stage='admitted'
       and (student_name is distinct from new_name or admission_number is distinct from new_number);
   end if;
   changes_config:=true;
  end if;
  update public.academyos_student_corrections set status=case when p_action='approve' then 'approved' else 'declined' end,
    reviewed_at=clock_timestamp(),reviewed_by=p_actor,reviewed_member=p_member,reviewer_name=who,comment=note
   where id=item.id returning * into item;
 end if;
 insert into public.academyos_student_correction_events(workspace_id,request_id,student_id,duplicate_id,actor_id,member_id,action)
   values(p_workspace,item.id,sid,dup,p_actor,p_member,p_action);
 if changes_config then
  update public.academyos_workspaces set configuration=config,revision=revision+1,updated_at=clock_timestamp()
    where id=p_workspace and revision=p_revision;
  if not found then raise exception using errcode='40001',message='Reload the school and review again.'; end if;
 end if;
 return jsonb_build_object('requestId',item.id,'status',item.status);
end;
$$;

-- Display the original enrolments without reassigning historical rows.
create or replace function public.academyos_read_student_transfers(
 p_workspace uuid,p_revision integer,p_actor uuid,p_member text,p_student text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 config jsonb:=public.academyos_student_register_scope(p_workspace,p_revision,p_actor,p_member);
 campuses text[]:=array(select public.academyos_approval_campuses(config,p_member));
 src jsonb;
 is_rte boolean;
 merged_sources jsonb;
 ids text[];
begin
 if not exists(select 1 from public.academyos_student_register_roster(config,campuses,array[p_student])) then
  raise exception using errcode='42501',message='Choose an enrolled student at your assigned campuses.';
 end if;
 -- Only combine archived history for a reviewer assigned to the original
 -- merge campus. Individual placements and transfers keep their own scope checks.
 select jsonb_object_agg(duplicate_id,duplicate->>'admissionNo') into merged_sources
 from public.academyos_student_corrections where workspace_id=p_workspace and student_id=p_student
   and kind='merge' and status='approved' and campus_id=any(campuses);
 ids:=array[p_student]||array(select jsonb_object_keys(merged_sources));
 select c into src from jsonb_array_elements(config->'classes') c
 where (c->'studentIds') ? p_student and c->>'campusId'=any(campuses);
 is_rte:=coalesce((src->'rteStudentIds') ? p_student,false);
 insert into public.academyos_student_register_events(workspace_id,actor_id,member_id,action,student_ids)
 values(p_workspace,p_actor,p_member,'read_transfers',ids);
 return jsonb_build_object('current',public.academyos_placement(config,src),'rte',is_rte,
  'today',public.academyos_transfer_today(config),'yearEnd',nullif(config#>>'{academic,end}',''),'revision',p_revision,
  'yearStart',nullif(config#>>'{academic,start}',''),
  'placements',coalesce((
    select jsonb_agg(placement||jsonb_build_object('mergedFrom',merged_sources->>student_id,'startsOn',starts_on,'endsOn',ends_before-1)
      order by recorded_at desc)
    from public.academyos_student_placements where workspace_id=p_workspace and student_id=any(ids)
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
   select jsonb_agg(jsonb_build_object('id',id,'mergedFrom',merged_sources->>student_id,'source',source,'destination',destination,'reason',reason,
    'effectiveOn',effective_on,'requestedBy',requested_name,'requestedAt',requested_at,'appliedAt',applied_at,
    'cancelledAt',cancelled_at,'cancelledBy',cancelled_name) order by requested_at desc,id)
   from public.academyos_student_transfers where workspace_id=p_workspace and student_id=any(ids)
   and source->>'campusId'=any(campuses) and destination->>'campusId'=any(campuses)
  ),'[]'));
end;
$$;

-- Do not strand a request or expose it to the new campus if a student moves
-- while awaiting review. Never let an import revive a retired source ID.
create function public.academyos_guard_student_corrections()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from public.academyos_student_corrections r join jsonb_array_elements(new.configuration->'students') s
    on s->>'id'=r.duplicate_id where r.workspace_id=new.id and r.status='approved' and r.duplicate_id is not null) then
  raise exception using errcode='40001',message='A merged student ID cannot be reused.';
 end if;
 if exists(select 1 from public.academyos_student_corrections where workspace_id=new.id and status='pending') then
  with active as materialized (
    select student_id,campus_id from public.academyos_student_register_roster(new.configuration,
     array(select c->>'id' from jsonb_array_elements(new.configuration->'campuses') c))
  ), closed as (
    update public.academyos_student_corrections r set status='declined',reviewed_at=clock_timestamp(),
     reviewer_name='School register',comment='Closed because a student left the original campus. Submit a new request if needed.'
     where r.workspace_id=new.id and r.status='pending' and (
       not exists(select 1 from active a where a.student_id=r.student_id and a.campus_id=r.campus_id)
       or (r.duplicate_id is not null and not exists(select 1 from active a where a.student_id=r.duplicate_id and a.campus_id=r.campus_id)))
     returning id,student_id,duplicate_id
  )
  insert into public.academyos_student_correction_events(workspace_id,request_id,student_id,duplicate_id,action)
   select new.id,id,student_id,duplicate_id,'close' from closed;
 end if;
 return new;
end;
$$;
create trigger academyos_guard_student_corrections after update of configuration on public.academyos_workspaces
 for each row when (old.configuration->'students' is distinct from new.configuration->'students'
  or old.configuration->'classes' is distinct from new.configuration->'classes'
  or old.configuration->'campuses' is distinct from new.configuration->'campuses')
 execute function public.academyos_guard_student_corrections();

revoke all on function public.academyos_register_identity(uuid,jsonb,text[],text),
 public.academyos_correction_refs(uuid,jsonb,text,text),
 public.academyos_check_student_merge(uuid,jsonb,text[],jsonb,jsonb),
 public.academyos_merge_register_records(uuid,jsonb,text,text),
 public.academyos_guard_student_corrections(),
 public.academyos_student_corrections(uuid,integer,uuid,text,text,jsonb)
 from public,anon,authenticated,service_role;
grant execute on function public.academyos_student_corrections(uuid,integer,uuid,text,text,jsonb) to service_role;
commit;
notify pgrst,'reload schema';
