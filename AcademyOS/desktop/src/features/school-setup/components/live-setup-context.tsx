'use client';
import {useCallback,useEffect,useRef,useState,type ReactNode} from 'react';
import {initialState,id,type State} from '@/features/school-setup/lib/model';
import {loadCloudWorkspace,workspaceRequest,type CloudWorkspace} from '@/features/school-setup/lib/cloud-workspace';
import {WorkspaceLoading} from '@/shared/ui/workspace-loading';
import {SetupContext,type SetupStore} from './setup-context';
import {useWorkspaceChanges} from '@/shared/hooks/change-feed-provider';
import {configChange} from '@/shared/lib/change-feed';
export function LiveSetupProvider({children,initialWorkspace}:{children:ReactNode;initialWorkspace?:CloudWorkspace|null}){
 // The owner layout already read the school on the server; start from it instead of fetching again.
 const [state,setState]=useState<State>(()=>initialWorkspace?.configuration??initialState),[attempt,setAttempt]=useState(0),[ready,setReady]=useState(!!initialWorkspace),[error,setError]=useState(''),[toast,notify]=useState(''),[saving,setSaving]=useState(false);const workspaceId=useRef(initialWorkspace?.id??''),revision=useRef(initialWorkspace?.revision??0),queue=useRef(Promise.resolve()),latest=useRef(state),failed=useRef(false);
 const [lockedDepartmentIds,setLockedDepartmentIds]=useState<string[]>(initialWorkspace?.lockedDepartmentIds??[]);
 const revisedRosters=useRef(new WeakMap<NonNullable<State['classes']>,NonNullable<State['classes']>>());
 const preloaded=useRef(!!initialWorkspace);
 const syncCloud=useCallback((workspace:CloudWorkspace)=>{
  workspaceId.current=workspace.id;
  revision.current=workspace.revision;
  latest.current=workspace.configuration;
  setState(workspace.configuration);
  setLockedDepartmentIds(workspace.lockedDepartmentIds??[]);
 },[]);
 useEffect(()=>{if(preloaded.current){preloaded.current=false;return}let active=true;const controller=new AbortController();setError('');const timeout=setTimeout(()=>controller.abort(),20000);loadCloudWorkspace(controller.signal).then(w=>{if(active){syncCloud(w);setReady(true)}}).catch(e=>{if(active)setError(controller.signal.aborted?'The connection is taking too long. Please check your connection and try again.':e.message)}).finally(()=>clearTimeout(timeout));return()=>{active=false;clearTimeout(timeout);controller.abort()}},[attempt]);
 useEffect(()=>{if(toast){const timer=setTimeout(()=>notify(''),4000);return()=>clearTimeout(timer)}},[toast]);
 // Allocation writes and other sessions can both advance the school revision.
 // Never replace local edits or another school's setup with a delayed response.
 const reloadWorkspace=useCallback(async()=>{
  const pending=queue.current,school=workspaceId.current;
  await pending;
  if(!school||school!==workspaceId.current||failed.current||queue.current!==pending)return;
  const workspace=await loadCloudWorkspace(AbortSignal.timeout(15000));
  if(workspace.id===school&&school===workspaceId.current&&workspace.revision>revision.current&&
     !failed.current&&queue.current===pending)syncCloud(workspace);
 },[syncCloud]);
 const refreshWorkspace=useCallback(()=>reloadWorkspace().catch(()=>{
  notify('Could not refresh class assignments. Reload before editing classes.');
 }),[reloadWorkspace]);
 useWorkspaceChanges([configChange],()=>{
  if(!ready||failed.current||latest.current!==state||saving)return;
  reloadWorkspace().catch(()=>{});
 });
 function update(change:(s:State)=>State,message:string,invalidate=true){
  if(failed.current){notify('Reload the workspace before making further changes.');return}
  const current=latest.current,next=change(current);
  const value={...next,checks:invalidate?[]:next.checks,activated:invalidate?false:next.activated,
   activity:[{id:id(),text:message,recordedAt:new Date().toISOString()},...current.activity].slice(0,20)};
  latest.current=value;setState(value);setSaving(true);
  queue.current=queue.current.then(async()=>{
   if(failed.current)return;
   try{
    // Carry a revoked assignment through queued edits that did not edit this roster.
    const revised=value.classes&&revisedRosters.current.get(value.classes);
    const result=await workspaceRequest<{revision:number;classes?:State['classes']}>('PATCH',{
     workspaceId:workspaceId.current,state:revised?{...value,classes:revised}:value,revision:revision.current,
    });
    revision.current=result.revision;
    const classes=result.classes??revised;
    if(classes&&value.classes)revisedRosters.current.set(value.classes,classes);
    if(latest.current===value){
     if(classes){
      latest.current={...value,classes};
      setState(latest.current);
     }
     setSaving(false);
    }
    notify(message);
   }catch(e){failed.current=true;setError((e as Error).message);setSaving(false)}
  });
 }
 const store:SetupStore={state,ready,storageError:!!error,toast,notify,update,reset:()=>notify('Cloud workspaces cannot be reset to demo data.'),cloud:true,saving,workspaceId:workspaceId.current,revision:revision.current,lockedDepartmentIds,syncCloud,refreshWorkspace};
 if(!ready)return <WorkspaceLoading key={attempt} error={error} noWorkspace={error==='No school workspace is linked to this account.'} onRetry={()=>setAttempt(value=>value+1)}/>;
 return <SetupContext.Provider value={store}>{error&&<div className="storage-banner" role="alert">{error} <button onClick={()=>location.reload()}>Reload school workspace</button></div>}{children}</SetupContext.Provider>
}
