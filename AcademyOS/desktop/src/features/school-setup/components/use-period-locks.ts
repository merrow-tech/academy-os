'use client';

import {useCallback, useEffect, useRef, useState} from 'react';
import {academicRequest} from '@/shared/hooks/use-academic-resource';
import {schoolDate} from '@/shared/lib/dates';
import {validSchoolTimezone} from '@/shared/lib/school-timezones';
import {sampleDate, sampleWorkspace} from '@/features/staff-shell/components/role-dashboard/sample-school';
import {loadCloudWorkspace} from '../lib/cloud-workspace';
import {demoHistory, lockActionError, saveDemoPeriods, type LockAction, type PeriodHistory, type PeriodKind} from '../lib/academic-locks';
import {useSetup} from './setup-context';

const endpoint = '/api/workspace/period-locks';

export function usePeriodLocks() {
  const {cloud,state,workspaceId,revision,saving,storageError,update,notify,syncCloud} = useSetup();
  const [busy,setBusy] = useState(false);
  const inFlight = useRef(false);
  const zone = validSchoolTimezone(state.school.timezone) ? state.school.timezone : 'UTC';
  const preview = !cloud && workspaceId === sampleWorkspace;
  const [today,setToday] = useState(() => preview ? sampleDate : schoolDate(zone));
  useEffect(()=>{
    if (preview) return;
    const tick = () => setToday(schoolDate(zone));
    tick();
    const timer = window.setInterval(tick,60000);
    return () => clearInterval(timer);
  },[zone,preview]);

  const readHistory = useCallback(async (before?:number):Promise<PeriodHistory>=>{
    if (!cloud) return demoHistory(state,before);
    if (!workspaceId) throw new Error('Choose a school first.');
    const params = new URLSearchParams({workspaceId});
    if (before) params.set('before',String(before));
    return academicRequest<PeriodHistory>(endpoint+'?'+params,{signal:AbortSignal.timeout(15000)});
  },[cloud,state,workspaceId]);

  async function changeLock(kind:PeriodKind, id:string, action:LockAction, reason?:string) {
    if (inFlight.current || saving || storageError) throw new Error('Wait until your school changes are saved.');
    const error = lockActionError(state.academic,today,kind,id,action,reason);
    if (error) throw new Error(error);
    const key = kind==='term' ? 'terms' : 'assessmentPeriods';
    const name = state.academic[key]?.find(item=>item.id===id)?.name;
    const message = name + (action==='lock' ? ' locked.' : ' reopened.');
    if (!cloud) {
      const at = new Date().toISOString();
      update(current=>{
        const rows = current.academic[key]?.map(item=>{
          if (item.id!==id) return item;
          const next = {...item};
          if (action==='lock') next.lockedAt=at;
          else delete next.lockedAt;
          return next;
        });
        return saveDemoPeriods(current,{...current.academic,[key]:rows},reason);
      },message,false);
      return;
    }
    if (!workspaceId || revision===undefined || !syncCloud) throw new Error('Reload your school before continuing.');
    inFlight.current = true;
    setBusy(true);
    try {
      const saved = await academicRequest<{revision:number}>(endpoint,{
        method:'POST',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(20000),
        body:JSON.stringify({workspaceId,revision,kind,id,action,reason:action==='reopen'?reason?.trim():undefined}),
      });
      try {
        const workspace = await loadCloudWorkspace(AbortSignal.timeout(15000));
        if (workspace.id!==workspaceId || workspace.revision<saved.revision) throw new Error();
        syncCloud(workspace);
        notify(message);
      } catch {
        // The transaction committed. Never leave the previous lock state editable.
        window.location.reload();
      }
    } finally {
      inFlight.current=false;
      setBusy(false);
    }
  }
  return {today,busy,changeLock,readHistory};
}
