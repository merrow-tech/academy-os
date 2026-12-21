begin;

-- The datesheet RPC publishes by ID and revision only. Recheck the stored
-- subject and class against the same workspace row it locked for the caller.
create function public.academyos_check_exam_subject()
returns trigger language plpgsql security invoker set search_path='' as $$
declare
 config jsonb;
 class_grade text;
begin
 select configuration into config from public.academyos_workspaces where id=new.workspace_id for share;
 select c->>'grade' into class_grade from jsonb_array_elements(config->'classes') c
 where c->>'id'=new.class_id and c->>'campusId'=new.campus_id;
 if exists (
   select 1 from jsonb_array_elements(config#>'{academic,subjectProfiles}') profile
   where profile->>'name'=new.subject and not exists (
     select 1 from jsonb_array_elements(profile->'offerings') offering
     where offering->>'grade'=class_grade
   )
 ) then
   raise exception using errcode='22023',message='Choose a subject offered for this class before saving or publishing.';
 end if;
 return new;
end;
$$;
revoke all on function public.academyos_check_exam_subject() from public,anon,authenticated,service_role;

create trigger academyos_check_exam_subject
 before insert or update of campus_id,class_id,subject,status on public.academyos_exam_sessions
 for each row when (new.status<>'cancelled') execute function public.academyos_check_exam_subject();

commit;
