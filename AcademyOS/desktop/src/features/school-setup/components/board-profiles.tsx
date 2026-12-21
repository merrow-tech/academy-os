'use client';

import {useRef,useState,type RefObject} from 'react';
import {BookOpenCheck,Check,ChevronRight,FilePenLine,History,Plus,RefreshCw,RotateCcw,Send} from 'lucide-react';
import {useAcademicRequest,useAcademicResource} from '@/shared/hooks/use-academic-resource';
import {validSchoolTimezone} from '@/shared/lib/school-timezones';
import {RecordTime} from '@/shared/ui/record-facts';
import {Modal} from '@/shared/ui/primitives';
import {AppEmpty,AppError,AppLoading,AppToast} from '@/shared/ui/workspace-data';
import {
  boardEndpoint,type BoardAccess,type BoardData,type BoardHistory,type BoardVersion,type BoardWrite,
} from '../lib/board-profiles';
import {BoardEditor} from './board-profile-editor';
import {BoardActivity,BoardChanges,boardName,BoardSummary} from './board-profile-summary';
import './board-profiles.css';

type Props={workspaceId:string;access:BoardAccess;timezone?:string;schoolBoard?:string};
type Action=BoardWrite['action'];
type Page='current'|'pending'|'history';
type Dialog={action:Action;revision:number;source?:BoardVersion};
const messages:Record<Action,string>={
  save:'Draft saved. Send it to a Director when it’s ready.',
  submit:'Sent to your school’s Directors for review.',
  approve:'Approved. This is now the current school profile.',
  return:'Sent back to the School Admin with your feedback.',
  restore:'Previous settings copied to a draft. Review them before submitting.',
  discard:'Draft discarded.',
};
const titles:Record<Action,string>={
  save:'Edit board profile',submit:'Submit for approval',approve:'Approve profile',
  return:'Request changes',discard:'Discard draft',restore:'Restore as draft',
};

function ProfileHistory({url,data,zone,owner,open}:{
  url:string;data:BoardData;zone:string;owner:boolean;open:(target:HTMLButtonElement,source:BoardVersion)=>void;
}) {
  const [pages,setPages]=useState<number[]>([]);
  const before=pages.at(-1);
  const history=useAcademicResource<BoardHistory>(url+'&history=1'+(before?'&before='+before:''));
  const versions=history.data?.versions??[];
  const last=versions.at(-1);
  return <section className="bp-card bp-history">
    <h3>Approved versions</h3>
    {owner&&<p>{data.pending?'Finish or discard the pending changes before restoring a version.':
      'Restoring a version creates a draft. A Director must approve it before it takes effect.'}</p>}
    {history.loading&&<AppLoading label="Loading approved versions…"/>}
    {history.error&&<AppError message={history.error} onRetry={history.reload}/>}
    {history.data&&!versions.length&&<p>No versions have been approved yet.</p>}
    {versions.map(v=><details key={v.version}>
      <summary>
        <ChevronRight size={16} aria-hidden="true"/>
        <span><strong>Version {v.version} · {boardName(v.profile)}</strong>
          <span>Approved by {v.approvedBy} <RecordTime at={v.approvedAt} timezone={zone}/></span>
        </span>
        {data.active?.version===v.version&&<span className="bp-status">Current</span>}
      </summary>
      <p>Submitted by {v.submittedBy} <RecordTime at={v.submittedAt} timezone={zone}/></p>
      {v.restoredFrom!==null&&<p>Based on version {v.restoredFrom}</p>}
      <BoardSummary profile={v.profile}/>
      {owner&&data.active?.version!==v.version&&<button className="button" type="button" disabled={!!data.pending}
        aria-label={'Restore version '+v.version} aria-haspopup="dialog" onClick={e=>open(e.currentTarget,v)}>
        <RotateCcw size={15} aria-hidden="true"/>Restore as draft
      </button>}
    </details>)}
    {(!!pages.length||history.data?.hasMore)&&<div className="bp-actions">
      {!!pages.length&&<button className="button" type="button" onClick={()=>setPages(p=>p.slice(0,-1))}>Newer versions</button>}
      {history.data?.hasMore&&last&&<button className="button" type="button" onClick={()=>setPages(p=>[...p,last.version])}>Older versions</button>}
    </div>}
  </section>;
}

function BoardDialog({dialog,data,schoolBoard,returnFocus,onClose,onWrite,working,error}:{
  dialog:Dialog;data:BoardData;schoolBoard?:string;returnFocus:RefObject<HTMLButtonElement|null>;
  onClose:()=>void;onWrite:(write:BoardWrite)=>void;working:boolean;error:string;
}) {
  const {action,revision,source}=dialog;
  const [feedback,setFeedback]=useState('');
  const stale=revision!==data.revision;
  const disabled=stale||working;
  const prior=data.active;
  const initial=data.pending?.profile??prior?.profile;
  const title=action==='save'&&!initial?'Create board profile':titles[action];
  const reason=feedback.trim();
  return <Modal title={title} eyebrow="Board profiles" wide={action==='save'} className="bp-dialog"
    closeOnBackdrop={false} returnFocus={returnFocus} onClose={onClose}>
    <div className="modal-body bp-body" data-ph-no-capture data-ph-no-record>
      {stale?<p role="alert" className="bp-error">The profile changed while this window was open. Close it and review the latest version.</p>:
        action==='save'?<BoardEditor initial={initial} schoolBoard={schoolBoard} disabled={disabled} onCancel={onClose}
          onSave={profile=>onWrite({action,values:{revision,profile}})}/>:
        <form onSubmit={e=>{
          e.preventDefault();
          if(disabled)return;
          if(action==='return'){if(reason)onWrite({action,values:{revision,reason}});}
          else if(action==='restore'){if(source)onWrite({action,values:{revision,version:source.version}});}
          else onWrite({action,values:{revision}});
        }}>
          {action==='restore'&&source&&<p>Copy version {source.version} of {boardName(source.profile)} into a new draft? Your current rules stay in place until a Director approves the draft.</p>}
          {action==='submit'&&<p>Send {initial&&boardName(initial)} to a Director for approval? You can edit it again if the Director requests changes.</p>}
          {action==='approve'&&<p>Make {initial&&boardName(initial)} version {(prior?.version??0)+1} the current profile for this school? Existing marks and reports will stay the same.</p>}
          {action==='discard'&&<p>Delete these unpublished changes? Approved versions will stay in the history.</p>}
          {action==='return'&&<label>What should the School Admin change?
            <textarea placeholder="Explain what needs updating before approval" rows={4} required maxLength={500}
              value={feedback} disabled={working} onChange={e=>setFeedback(e.target.value)}/>
          </label>}
          <div className="bp-actions">
            <button type="button" className="button" onClick={onClose}>Cancel</button>
            <button type="submit" className="button primary" disabled={disabled||(action==='return'&&!reason)}>{title}</button>
          </div>
        </form>}
      {working&&<p role="status">Saving changes…</p>}
      {!stale&&error&&<p className="bp-error" role="alert">{error}</p>}
    </div>
  </Modal>;
}

// Scope even unsaved form state to one school and one role.
export function BoardProfiles(props:Props) {
  return <BoardWorkspace key={props.workspaceId+'-'+props.access} {...props}/>;
}

function BoardWorkspace({workspaceId,access,timezone,schoolBoard}:Props) {
  const url=boardEndpoint+'?'+new URLSearchParams({workspaceId,access});
  const resource=useAcademicResource<BoardData>(url,true);
  const request=useAcademicRequest();
  const trigger=useRef<HTMLButtonElement>(null);
  const [dialog,setDialog]=useState<Dialog>();
  const [working,setWorking]=useState(false);
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const [page,setPage]=useState<Page>();
  const [saved,setSaved]=useState<BoardData>();
  const data=saved&&resource.data&&saved.revision>resource.data.revision?saved:resource.data;
  const owner=access==='owner';
  const zone=validSchoolTimezone(timezone)?timezone:'UTC';
  if(resource.error)return <AppError message={resource.error} onRetry={resource.reload}/>;
  if(!data)return <AppLoading label="Loading board profiles…"/>;
  const {active,pending,revision}=data;
  const selected=page==='history'?'history':pending&&(page!=='current'||!active)?'pending':'current';
  const draft=selected==='pending'?pending:null;
  const profile=draft?.profile??active?.profile;
  const locked=working||resource.loading;
  const status=draft?.status==='submitted'?'Awaiting approval':draft?.status==='returned'?'Changes requested':'Draft';
  function open(target:HTMLButtonElement,action:Action,source?:BoardVersion) {
    trigger.current=target;
    setDialog({action,revision,source});setError('');setMessage('');
  }
  async function write(change:BoardWrite) {
    if(working)return;
    setWorking(true);setError('');
    try {
      const result=await request<BoardData>(boardEndpoint,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({workspaceId,access,...change})});
      setSaved(result);setDialog(undefined);setMessage(messages[change.action]);
      setPage(result.pending?'pending':'current');
      resource.reload();
    } catch(e) {
      setError(e instanceof Error?e.message:'Could not update this profile. Refresh and try again.');
    } finally {setWorking(false);}
  }
  const actions=(action:Action,text=titles[action],primary=false)=>{
    const Glyph=action==='submit'?Send:action==='approve'?Check:action==='save'?FilePenLine:null;
    return <button type="button" className={'button'+(primary?' primary':'')} aria-haspopup="dialog"
      disabled={locked} onClick={e=>open(e.currentTarget,action)}>
      {Glyph&&<Glyph size={15} aria-hidden="true"/>}{text}
    </button>;
  };
  return <section className="bp-panel" id="board-profiles" aria-label="School board profiles" data-ph-no-capture data-ph-no-record>
    <div className="bp-row bp-toolbar">
      <div className="bp-switcher" role="group" aria-label="Profile views">
        {(active||!pending)&&<button type="button" aria-pressed={selected==='current'} onClick={()=>setPage('current')}>Current profile</button>}
        {pending&&<button type="button" aria-pressed={selected==='pending'} onClick={()=>setPage('pending')}>
          {pending.status==='submitted'?'Review':pending.status==='returned'?'Changes requested':'Draft'}</button>}
        <button type="button" aria-pressed={selected==='history'} onClick={()=>setPage('history')}>
          <History size={15} aria-hidden="true"/>Version history</button>
      </div>
      <button type="button" className="button" aria-label="Refresh profiles" disabled={locked} onClick={()=>{setError('');resource.reload();setSaved(undefined);}}>
        <RefreshCw size={15} aria-hidden="true"/>{resource.loading?'Refreshing…':'Refresh'}
      </button>
    </div>
    {!dialog&&error&&<p role="alert" className="bp-error">{error}</p>}
    <div className="bp-layout">
      {selected==='history'?<ProfileHistory url={url} zone={zone} data={data} owner={owner}
        key={revision} open={(target,source)=>open(target,'restore',source)}/>:
        !profile?<div className="bp-card"><AppEmpty icon={BookOpenCheck} title="No approved profile yet"
          action={owner&&<button type="button" className="button primary" disabled={locked} aria-haspopup="dialog"
            onClick={e=>open(e.currentTarget,'save')}><Plus size={15} aria-hidden="true"/>Create board profile</button>}>
          {owner?'Set academic rules and create assessment templates. A Director will review them before they take effect.':
            'When a School Admin submits a board profile, you can review it here.'}
        </AppEmpty></div>:
        <article className="bp-card bp-profile">
          <div className="bp-row bp-masthead">
            <div>
              <div className="bp-row bp-identity">
                <h2>{boardName(profile)}</h2>
                <span className="bp-status" data-pending={!!draft}>{draft?status:'Approved · Version '+active?.version}</span>
              </div>
              {draft?<p>{draft.status==='submitted'?'Submitted':draft.status==='returned'?'Returned':'Saved'} by {draft.updatedBy} <RecordTime at={draft.updatedAt} timezone={zone}/></p>:
                active&&<p>Approved by {active.approvedBy} <RecordTime at={active.approvedAt} timezone={zone}/></p>}
              {draft?.restoredFrom!=null&&<p>Based on version {draft.restoredFrom}</p>}
            </div>
            {owner&&!pending&&actions('save','Edit profile',true)}
          </div>
          {draft&&<div className="bp-review">
            {draft.reason&&<p><strong>Director’s feedback</strong> {draft.reason}</p>}
            <p>{draft.status==='submitted'?
              (owner?'A Director needs to review this submission. You’ll see the decision here.':'Review the proposed rules and templates before approving them for the school.'):
              'Only the School Admin can see this draft. A Director must approve it before it takes effect.'}</p>
            {owner&&draft.status!=='submitted'&&<div className="bp-actions">
              {actions('discard')}{actions('save','Edit draft',draft.status==='returned')}
              {draft.status==='draft'&&actions('submit','Submit for approval',true)}
            </div>}
            {!owner&&draft.status==='submitted'&&<div className="bp-actions">{actions('return')}{actions('approve','Approve profile',true)}</div>}
          </div>}
          <BoardSummary profile={profile}/>
          <p className="bp-caption">These settings belong to your school. They do not certify board affiliation or change previously recorded marks.</p>
        </article>}
      <aside>
        {draft&&active&&<BoardChanges current={active.profile} proposed={draft.profile}/>}
        {!!data.events.length&&<BoardActivity events={data.events} zone={zone}/>}
      </aside>
    </div>
    {dialog&&<BoardDialog dialog={dialog} data={data} working={working} error={error} schoolBoard={schoolBoard}
      onClose={()=>{setDialog(undefined);setError('');}} returnFocus={trigger} onWrite={write}/>}
    <AppToast message={message}/>
  </section>;
}
