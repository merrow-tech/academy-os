begin;

-- Current locks are part of the versioned school calendar. Once a rollover has
-- replaced that calendar, the final lock state is in its immutable archive events.
create index academyos_archived_period_locks
 on public.academyos_academic_period_events(workspace_id,(before_entry->>'start'),(before_entry->>'end'))
 where action='archive' and before_entry->>'lockedAt' is not null;

create function public.academyos_require_open_school_days(
 p_workspace uuid, p_start date, p_end date default null
) returns void language plpgsql security invoker set search_path='' as $$
declare
 academic jsonb;
 starts text:=to_char(p_start,'YYYY-MM-DD');
 ends text:=to_char(coalesce(p_end,p_start),'YYYY-MM-DD');
begin
 -- Serialize record changes against lock, reopen and rollover on the same row.
 select configuration->'academic' into academic
 from public.academyos_workspaces where id=p_workspace for share;
 if not found then return; end if; -- The whole workspace is being removed.
 if exists (
   select 1 from public.academyos_academic_period_events
   where workspace_id=p_workspace and action='archive' and before_entry->>'lockedAt' is not null
     and before_entry->>'start'<=ends and before_entry->>'end'>=starts
 ) then
  raise exception using errcode='40001',
   message='This academic period was locked at year rollover. Archived periods cannot be reopened.';
 end if;
 if exists (
   select 1 from jsonb_array_elements(coalesce(academic->'terms','[]') ||
     coalesce(academic->'assessmentPeriods','[]')) period
   where period->>'lockedAt' is not null and period->>'start'<=ends and period->>'end'>=starts
 ) then
  raise exception using errcode='40001',
   message='This academic period is locked. Ask the school admin to reopen it before making changes.';
 end if;
end;
$$;

-- Check both sides of a move. A change of class, teacher or date must not
-- silently remove an item from a locked period or move an open item into one.
create function public.academyos_guard_academic_record()
returns trigger language plpgsql security definer set search_path='' as $$
declare
 actor_fields constant text[]:=array['cover_assigned_by','saved_by','created_by','published_by','closed_by'];
begin
 -- ON DELETE SET NULL for a removed sign-in must still clear actor references.
 if tg_op='UPDATE' and pg_trigger_depth()>1 and
   tg_table_name in ('academyos_timetable_periods','academyos_attendance_registers','academyos_report_runs') and
   to_jsonb(old)-actor_fields=to_jsonb(new)-actor_fields then
  return new;
 end if;

 case tg_table_name
  when 'academyos_timetable_periods','academyos_exam_sessions','academyos_school_calendar_events' then
   perform public.academyos_require_open_school_days(x.workspace_id,x.school_date)
   from (select old.workspace_id,old.school_date union select new.workspace_id,new.school_date) x
   where x.workspace_id is not null;
  when 'academyos_attendance_registers' then
   perform public.academyos_require_open_school_days(p.workspace_id,p.school_date)
   from public.academyos_timetable_periods p where p.id in (old.period_id,new.period_id);
  when 'academyos_homework' then
   perform public.academyos_require_open_school_days(x.workspace_id,x.due_date)
   from (select old.workspace_id,old.due_date union select new.workspace_id,new.due_date) x
   where x.workspace_id is not null;
  when 'academyos_marks_windows' then
   perform public.academyos_require_open_school_days(x.workspace_id,x.opens_on,x.closes_on)
   from (select old.workspace_id,old.opens_on,old.closes_on union
         select new.workspace_id,new.opens_on,new.closes_on) x where x.workspace_id is not null;
  when 'academyos_report_runs' then
   -- Reports belong to their selected marks windows, not the entire year.
   perform public.academyos_require_open_school_days(w.workspace_id,w.opens_on,w.closes_on)
   from public.academyos_marks_windows w
   where (w.workspace_id=old.workspace_id and w.id=any(old.window_ids))
      or (w.workspace_id=new.workspace_id and w.id=any(new.window_ids));
  when 'academyos_lesson_plans' then
   perform public.academyos_require_open_school_days(t.workspace_id,x.school_date)
   from (select old.topic_id,old.school_date union select new.topic_id,new.school_date) x
   join public.academyos_syllabus_topics t on t.id=x.topic_id;
  when 'academyos_syllabus_topics' then
   -- A topic deletion cascades to plans after the topic itself has gone.
   perform public.academyos_require_open_school_days(old.workspace_id,p.school_date)
   from public.academyos_lesson_plans p where p.topic_id=old.id;
 end case;
 if tg_op='DELETE' then return old; end if;
 return new;
end;
$$;

-- Attendance, marks and reports replace a roster in batches. Resolve each
-- distinct parent once per statement, never one workspace lookup per student.
create function public.academyos_guard_academic_roster()
returns trigger language plpgsql security definer set search_path='' as $$
declare
 ids uuid[];
begin
 if tg_op='UPDATE' then
  execute format('select array(select %1$I from changed union select %1$I from prior)',tg_argv[0]) into ids;
 else
  execute format('select array(select distinct %I from changed)',tg_argv[0]) into ids;
 end if;
 if cardinality(ids)=0 then return null; end if;
 case tg_table_name
  when 'academyos_attendance_entries' then
   perform public.academyos_require_open_school_days(p.workspace_id,p.school_date)
   from public.academyos_timetable_periods p where p.id=any(ids);
  when 'academyos_homework_reviews' then
   perform public.academyos_require_open_school_days(h.workspace_id,h.due_date)
   from public.academyos_homework h where h.id=any(ids);
  when 'academyos_marks_entries' then
   perform public.academyos_require_open_school_days(w.workspace_id,w.opens_on,w.closes_on)
   from public.academyos_marks_windows w where w.id=any(ids);
  when 'academyos_report_cards' then
   perform public.academyos_require_open_school_days(w.workspace_id,w.opens_on,w.closes_on)
   from public.academyos_report_runs r
   join public.academyos_marks_windows w on w.workspace_id=r.workspace_id and w.id=any(r.window_ids)
   where r.id=any(ids);
 end case;
 return null;
end;
$$;

revoke all on function public.academyos_require_open_school_days(uuid,date,date),
 public.academyos_guard_academic_record(),public.academyos_guard_academic_roster()
 from public,anon,authenticated,service_role;

do $triggers$
declare
 rel text;
 parent_key text;
begin
 foreach rel in array array['academyos_timetable_periods','academyos_exam_sessions',
   'academyos_school_calendar_events','academyos_attendance_registers','academyos_marks_windows',
   'academyos_report_runs','academyos_homework','academyos_lesson_plans'] loop
  execute format('create trigger academyos_protect_academic_record before insert or update or delete
   on public.%I for each row execute function public.academyos_guard_academic_record()',rel);
 end loop;
 for rel,parent_key in values ('academyos_attendance_entries','period_id'),('academyos_homework_reviews','homework_id'),
   ('academyos_marks_entries','window_id'),('academyos_report_cards','run_id') loop
  execute format('create trigger academyos_protect_roster_insert after insert on public.%I
   referencing new table as changed for each statement execute function public.academyos_guard_academic_roster(%L)',rel,parent_key);
  execute format('create trigger academyos_protect_roster_update after update on public.%I
   referencing old table as prior new table as changed for each statement execute function public.academyos_guard_academic_roster(%L)',rel,parent_key);
  execute format('create trigger academyos_protect_roster_delete after delete on public.%I
   referencing old table as changed for each statement execute function public.academyos_guard_academic_roster(%L)',rel,parent_key);
 end loop;
end;
$triggers$;

create trigger academyos_protect_academic_record before delete or update of workspace_id
 on public.academyos_syllabus_topics for each row execute function public.academyos_guard_academic_record();

commit;
