-- Run as the migration owner. No public HTTP endpoint or application secret.
begin;
create extension if not exists pg_cron;
select cron.schedule('academyos-student-transfers','* * * * *','select public.academyos_run_student_transfers()');
-- Enable the register controls and transfer writes together, only after scheduling succeeds.
create function public.academyos_student_transfers_ready() returns boolean
language sql stable set search_path='' as $$ select true $$;
revoke all on function public.academyos_student_transfers_ready() from public,anon,authenticated;
grant execute on function public.academyos_student_transfers_ready(),
 public.academyos_write_student_transfer(uuid,integer,uuid,text,text,text,text,date,text,uuid) to service_role;
notify pgrst,'reload schema';
commit;
