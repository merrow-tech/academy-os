-- Install after 20261215130000_teacher_allocations.sql as the migration owner.
-- Boundary changes also run lazily on requests, including during cron downtime.
begin;
create extension if not exists pg_cron;
select cron.schedule('academyos-teacher-allocations','* * * * *','select public.academyos_run_teacher_allocations()');
commit;
