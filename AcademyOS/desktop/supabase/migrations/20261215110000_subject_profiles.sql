begin;

-- Class placement is authoritative, including immediately after a transfer.
-- Build one lookup for the whole school when checking a setup change.
create function public.academyos_subject_class_grades(config jsonb)
returns jsonb language sql immutable set search_path='' as $$
 select coalesce(jsonb_object_agg(s.id,c->'grade') filter(where s.id is not null),'{}')
 from jsonb_array_elements(config->'classes') c
 cross join lateral jsonb_array_elements_text(c->'studentIds') s(id);
$$;

create function public.academyos_subject_group_eligible(
 offerings jsonb,kind text,student_ids text[],class_grades jsonb
) returns boolean language sql immutable set search_path='' as $$
 with allowed as (
   select coalesce(jsonb_agg(o->'grade'),'[]') grades from jsonb_array_elements(offerings) o
   where kind<>'elective' or o->>'rule'='elective'
 )
 select grades<>'[]' and not exists(
   select 1 from unnest(student_ids) s(id) where (grades ? (class_grades->>s.id)) is not true
 ) from allowed;
$$;

-- The group RPC already holds the workspace lock. Archiving and removing
-- members during roster sync cannot introduce an ineligible assignment.
create function public.academyos_guard_group_subject()
returns trigger language plpgsql security definer set search_path='' as $$
declare
 config jsonb;
 offerings jsonb;
begin
 if tg_op='UPDATE' and old.subject=new.subject and old.kind=new.kind and not old.archived
    and (old.student_ids=new.student_ids or old.student_ids @> new.student_ids) then return new; end if;
 select configuration into config from public.academyos_workspaces where id=new.workspace_id;
 select p->'offerings' into offerings from jsonb_array_elements(config#>'{academic,subjectProfiles}') p
 where p->>'name'=new.subject;
 if found and not public.academyos_subject_group_eligible(offerings,new.kind,new.student_ids,
   public.academyos_subject_class_grades(config)) then
   raise exception using errcode='22023',message=case when new.kind='elective'
     then 'Choose an elective subject and students in grades where it is elective.'
     else 'Choose students in grades where this subject is offered.' end;
 end if;
 return new;
end;
$$;
create trigger academyos_guard_group_subject before insert or update on public.academyos_academic_groups
 for each row when (new.kind<>'house' and not new.archived)
 execute function public.academyos_guard_group_subject();

create function public.academyos_validate_subject_profiles()
returns trigger language plpgsql security definer set search_path='' as $$
declare
 academic jsonb:=new.configuration->'academic';
 profiles jsonb:=academic->'subjectProfiles';
 prior jsonb:=old.configuration->'academic';
 profile jsonb;
 class_grades jsonb;
begin
 if profiles is null and coalesce(prior->'subjectProfiles','[]')<>'[]' then
   raise exception using errcode='40001',message='Reload the subject profiles before saving school setup.';
 end if;
 if profiles is null or profiles='[]' then return new; end if;

 -- Older schools have only subjects and grades. Check profile structure on
 -- changes to those lists, without revalidating them for each roster edit.
 if (profiles,academic->'subjects',academic->'grades') is distinct from
    (prior->'subjectProfiles',prior->'subjects',prior->'grades') then
   if jsonb_typeof(profiles)<>'array' or jsonb_typeof(academic->'subjects') is distinct from 'array'
      or jsonb_typeof(academic->'grades') is distinct from 'array'
      or exists(select 1 from jsonb_array_elements((academic->'subjects')||(academic->'grades')) v
        where jsonb_typeof(v)<>'string') then
     raise exception using errcode='22023',message='Choose the subjects and grades for this school.';
   end if;
   if exists(select 1 from jsonb_array_elements(profiles) p group by p->>'name' having count(*)>1)
      or exists(select 1 from jsonb_array_elements(profiles) p group by p->>'code' having count(*)>1) then
     raise exception using errcode='22023',message='Use one profile per subject and a unique code for each subject.';
   end if;
   for profile in select * from jsonb_array_elements(profiles) loop
     if jsonb_typeof(profile)<>'object' or profile-array['name','code','offerings']<>'{}'
        or jsonb_typeof(profile->'name') is distinct from 'string'
        or length(profile->>'name') not between 1 and 100 or profile->>'name'<>btrim(profile->>'name')
        or profile->>'name' ~ '[[:cntrl:]]' or not (academic->'subjects' ? (profile->>'name'))
        or jsonb_typeof(profile->'code') is distinct from 'string'
        or (profile->>'code') collate "C" !~ '^[A-Z0-9][A-Z0-9._-]{0,19}$' then
       raise exception using errcode='22023',message='Choose a current subject and a valid uppercase subject code.';
     end if;
     if jsonb_typeof(profile->'offerings') is distinct from 'array' or profile->'offerings'='[]'
        or exists(select 1 from jsonb_array_elements(profile->'offerings') o group by o->>'grade' having count(*)>1) then
       raise exception using errcode='22023',message='Choose at least one grade and list each grade only once per subject.';
     end if;
     if exists(
       select 1 from jsonb_array_elements(profile->'offerings') o
       where jsonb_typeof(o)<>'object' or o-array['grade','rule','language','theory','practical']<>'{}'
         or jsonb_typeof(o->'grade') is distinct from 'string'
         or length(o->>'grade') not between 1 and 40 or o->>'grade'<>btrim(o->>'grade')
         or o->>'grade' ~ '[[:cntrl:]]' or not (academic->'grades' ? (o->>'grade'))
         or coalesce(o->>'rule','') not in ('compulsory','elective')
         or coalesce(o->>'language','') not in ('none','first','second','third','additional')
         -- The practical mark must be the exact complement of an integer from 0 to 100.
         or case when jsonb_typeof(o->'theory')='number' and jsonb_typeof(o->'practical')='number' then
           (o->>'theory')::numeric not between 0 and 100
           or (o->>'theory')::numeric<>trunc((o->>'theory')::numeric)
           or 100-(o->>'theory')::numeric<>(o->>'practical')::numeric
         else true end
     ) then
       raise exception using errcode='22023',
         message='Check each grade, subject rule and language. Use whole theory and practical percentages adding up to 100.';
     end if;
   end loop;
 elsif new.configuration->'classes' is not distinct from old.configuration->'classes' then
   return new;
 end if;

 -- An elective can still have a teacher assigned to a regular class.
 if exists(
   select 1 from jsonb_array_elements(new.configuration->'classes') c
   cross join lateral jsonb_array_elements(c->'subjectTeachers') t
   join jsonb_array_elements(profiles) p on p->>'name'=t->>'subject'
   where not exists(select 1 from jsonb_array_elements(p->'offerings') o where o->>'grade'=c->>'grade')
 ) then
   raise exception using errcode='P0001',
     message='Update class subject teachers before changing the subjects offered for this grade.';
 end if;
 class_grades:=public.academyos_subject_class_grades(new.configuration);
 if exists(
   select 1 from public.academyos_academic_groups g join jsonb_array_elements(profiles) p on p->>'name'=g.subject
   where g.workspace_id=new.id and not g.archived and g.kind<>'house'
     and not public.academyos_subject_group_eligible(p->'offerings',g.kind,g.student_ids,class_grades)
 ) then
   raise exception using errcode='P0001',
     message='Update or archive affected academic groups before changing subject offerings or student grades.';
 end if;
 return new;
end;
$$;

-- AFTER triggers fire in name order. Check the remaining groups after
-- academyos_sync_group_members has processed transfers and year rollover.
create trigger academyos_validate_subject_profiles after insert or update of configuration on public.academyos_workspaces
 for each row execute function public.academyos_validate_subject_profiles();

revoke all on function public.academyos_subject_class_grades(jsonb),
 public.academyos_subject_group_eligible(jsonb,text,text[],jsonb),
 public.academyos_guard_group_subject(),public.academyos_validate_subject_profiles()
 from public,anon,authenticated,service_role;
commit;
