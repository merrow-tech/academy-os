begin;

-- No signed links or client writes. Files pass through the scoped register API.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('student-documents','student-documents',false,3145728,array['application/pdf','image/jpeg','image/png']);

create policy academyos_private_student_documents on storage.objects as restrictive
 for all to anon,authenticated using (bucket_id<>'student-documents') with check (bucket_id<>'student-documents');

create table public.academyos_student_documents (
 id uuid primary key,
 workspace_id uuid not null references public.academyos_workspaces(id) on delete cascade,
 student_id text not null,
 kind text not null check(kind in ('birth_certificate','previous_tc','previous_report_card','address_proof','photo')),
 version integer not null check(version>0),
 revision uuid not null default gen_random_uuid(),
 filename text not null check(length(filename) between 1 and 160 and filename !~ '[[:cntrl:]]'),
 mime text not null check(mime in ('application/pdf','image/jpeg','image/png')),
 size_bytes integer not null check(size_bytes between 1 and 3145728),
 uploaded_at timestamptz not null default clock_timestamp(),
 uploaded_by text not null,
 expires_on date,
 status text not null default 'pending' check(status in ('pending','verified','rejected')),
 reviewed_at timestamptz,
 reviewed_by text,
 rejection_reason text check(length(btrim(rejection_reason)) between 1 and 300 and rejection_reason !~ '[[:cntrl:]]'),
 check ((status='rejected')=(rejection_reason is not null)),
 unique(workspace_id,student_id,kind,version)
);

-- Separate, append-only audit trail. Never include the file, filename or review notes.
create table public.academyos_student_document_events (
 id uuid primary key default gen_random_uuid(),
 workspace_id uuid not null references public.academyos_workspaces(id) on delete cascade,
 student_id text not null,
 campus_id text not null,
 actor_id uuid not null,
 member_id text not null,
 action text not null check(action in ('list','history','prepare_upload','upload','replace','verify','reject','expiry','download')),
 kind text,
 document_id uuid,
 previous_expiry date,
 new_expiry date,
 occurred_at timestamptz not null default clock_timestamp()
);
create index academyos_document_audit on public.academyos_student_document_events(workspace_id,student_id,occurred_at desc);
alter table public.academyos_student_documents enable row level security;
alter table public.academyos_student_document_events enable row level security;
revoke all on public.academyos_student_documents,public.academyos_student_document_events
 from public,anon,authenticated,service_role;
-- Reads are audited but must not themselves trigger another refresh.
select public.academyos_attach_change_feed('academyos_student_documents');

create function public.academyos_student_document(
 p_workspace uuid,p_revision integer,p_actor uuid,p_member text,p_student text,p_action text,
 p_kind text,p_id uuid,p_expected uuid,p_values jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 config jsonb:=public.academyos_student_register_scope(p_workspace,p_revision,p_actor,p_member);
 campus text;
 actor_name text;
 doc public.academyos_student_documents;
 result jsonb:='{}';
 event_action text:=p_action;
 expiry date;
 reason text;
begin
 select r.campus_id into campus from public.academyos_student_register_roster(config,
  array(select public.academyos_approval_campuses(config,p_member)),array[p_student]) r;
 if campus is null or p_student is null then
  raise exception using errcode='42501',message='This student is unavailable at your assigned campuses.';
 end if;
 select coalesce(nullif(m->>'name',''),p_member) into actor_name
  from jsonb_array_elements(config->'members') m where m->>'id'=p_member;

 if p_action is distinct from 'list' and (p_kind is null or p_kind not in
  ('birth_certificate','previous_tc','previous_report_card','address_proof','photo')) then
  raise exception using errcode='22023',message='Choose a valid document type.';
 end if;
 if p_action in ('list','history') then
  select jsonb_build_object('today',public.academyos_transfer_today(config),
    'records',coalesce(jsonb_agg(jsonb_build_object(
     'id',d.id,'kind',d.kind,'version',d.version,'revision',d.revision,
     'filename',d.filename,'size',d.size_bytes,'uploadedAt',d.uploaded_at,'uploadedBy',d.uploaded_by,
     'expiresOn',d.expires_on,'status',d.status,'reviewedAt',d.reviewed_at,'reviewedBy',d.reviewed_by,
     'reason',d.rejection_reason) order by d.version desc),'[]'))
  into result from (
   select *,row_number() over(partition by kind order by version desc) as position
    from public.academyos_student_documents
    where workspace_id=p_workspace and student_id=p_student and (p_action='list' or kind=p_kind)
  ) d where p_action='history' or d.position=1;
 elsif p_action='download' then
  select * into doc from public.academyos_student_documents
   where workspace_id=p_workspace and student_id=p_student and kind=p_kind and id=p_id;
  if not found then raise exception using errcode='42501',message='This document is unavailable.'; end if;
  result:=jsonb_build_object('mime',doc.mime,'version',doc.version);
 elsif p_action in ('prepare_upload','upload','verify','reject','expiry') then
  -- Serialize the first upload as well as edits. The register scope holds the school
  -- row for share, so a concurrent transfer cannot change campus during this check.
  perform pg_advisory_xact_lock(hashtextextended(p_workspace::text||':'||p_student||':'||p_kind,0));
  select * into doc from public.academyos_student_documents
   where workspace_id=p_workspace and student_id=p_student and kind=p_kind order by version desc limit 1;
  if p_id is null or doc.revision is distinct from p_expected or
    (p_action not in ('prepare_upload','upload') and doc.id is distinct from p_id) then
   raise exception using errcode='40001',message='This document has changed. Reload the documents and try again.';
  end if;
  expiry:=(p_values->>'expiresOn')::date;
  if p_action in ('prepare_upload','upload') then
   if p_action='upload' then
    if not exists(select 1 from storage.objects
      where bucket_id='student-documents' and name=p_workspace::text||'/'||p_id::text
       and metadata->>'mimetype'=p_values->>'mime' and metadata->>'size'=p_values->>'size') then
     raise exception using errcode='22023',message='The stored file could not be confirmed. Upload it again.';
    end if;
    insert into public.academyos_student_documents
      (id,workspace_id,student_id,kind,version,filename,mime,size_bytes,uploaded_by,expires_on)
    values(p_id,p_workspace,p_student,p_kind,coalesce(doc.version,0)+1,p_values->>'filename',
      p_values->>'mime',(p_values->>'size')::integer,actor_name,expiry);
    if doc.id is not null then event_action:='replace'; end if;
   end if;
  elsif p_action='expiry' then
   if expiry is not distinct from doc.expires_on then
    raise exception using errcode='22023',message='Choose a different expiry date.';
   end if;
   update public.academyos_student_documents set expires_on=expiry,revision=gen_random_uuid() where id=doc.id;
  else
   reason:=nullif(btrim(p_values->>'reason'),'');
   if doc.status<>'pending' then
    raise exception using errcode='40001',message='This version has already been reviewed.';
   end if;
   if p_action='reject' and (reason is null or length(reason)>300 or reason ~ '[[:cntrl:]]') then
    raise exception using errcode='22023',message='Give a reason for rejecting this file.';
   end if;
   update public.academyos_student_documents set revision=gen_random_uuid(),
    status=case when p_action='verify' then 'verified' else 'rejected' end,
    rejection_reason=case when p_action='reject' then reason end,
    reviewed_at=clock_timestamp(),reviewed_by=actor_name where id=doc.id;
  end if;
 else
  raise exception using errcode='22023',message='Choose a valid document action.';
 end if;
 insert into public.academyos_student_document_events
  (workspace_id,student_id,campus_id,actor_id,member_id,action,kind,document_id,previous_expiry,new_expiry)
 values(p_workspace,p_student,campus,p_actor,p_member,event_action,p_kind,p_id,
  case when event_action in ('replace','expiry') then doc.expires_on end,expiry);
 return result;
end;
$$;

revoke all on function public.academyos_student_document(uuid,integer,uuid,text,text,text,text,uuid,uuid,jsonb)
 from public,anon,authenticated;
grant execute on function public.academyos_student_document(uuid,integer,uuid,text,text,text,text,uuid,uuid,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
