'use client';

import dynamic from 'next/dynamic';
import {useRef,useState,type FormEvent} from 'react';
import {CalendarDays,CheckCircle2,CopyPlus,History,RefreshCw,Send} from 'lucide-react';
import {useAcademicRequest,useAcademicResource} from '@/shared/hooks/use-academic-resource';
import {AppError,AppLoading,AppToast} from '@/shared/ui/workspace-data';
import {Modal} from '@/shared/ui/primitives';
import {RecordDate} from '@/shared/ui/record-facts';
import {validTaskDate} from '@/shared/lib/dates';
import {calendarRange,compareCalendars} from '../lib/calendar-comparison';
import {
  cloneCalendar,publicationEndpoint,publicationError,suggestedNextYear,
  type YearCalendar,type PublicationAccess,type PublicationData,type PublicationWrite,
} from '../lib/academic-publications';
import {CalendarDetails,CompareCalendar,PublicationHistory,StaffingCheck} from './publication-details';
import './academic-publications.css';

const Editor=dynamic(()=>import('./academic-year').then(module=>module.AcademicsScreen),
  {loading:()=><AppLoading label="Opening the draft…"/>});
type Props={workspaceId:string;access:PublicationAccess;onRefresh?:()=>void};
type Action=PublicationWrite['action'];
type Confirm='discard'|'publish'|'activate';
type EditorState={calendar:YearCalendar;revision:number;version:number;future:boolean};
const notices:Record<Action,string>={
  save:'Draft saved. Published dates are unchanged.',submit:'Sent to Academics for review.',
  return:'Changes requested. School Admin can edit the draft.',approve:'Approved. School Admin can now publish.',
  publish:'Calendar published.',discard:'Draft discarded.',activate:'The new academic year is active.',
};
const confirmation={
  discard:['Discard draft','This removes the working copy and any approval. Published dates and history will stay available.'],
  publish:['Publish calendar','Staff and families will see the approved dates and closures for their campuses.'],
  activate:['Start academic year','This switches the school to the published year. The previous calendar stays in history.'],
};

function CloneForm({source,open,cancel}:{source:YearCalendar;open:(year:YearCalendar)=>void;cancel:()=>void}){
  const [fields,setFields]=useState(()=>suggestedNextYear(source));
  const [error,setError]=useState('');
  function prepare(event:FormEvent){
    event.preventDefault();
    const {start,end}=fields,name=fields.name.trim();
    if(!name||name.toLowerCase()===source.name.trim().toLowerCase())return setError('Give the new year a different name.');
    if(!validTaskDate(start)||!validTaskDate(end)||start<=source.end||end<=start)
      return setError('Choose a start after the published year ends and a later end date.');
    try{open(cloneCalendar(source,name,start,end));}
    catch(e){setError(e instanceof Error?e.message:'Check the new dates and try again.');}
  }
  return <form className="yp-card yp-clone" onSubmit={prepare} onChange={()=>setError('')}>
    <h3>Clone {source.name}</h3>
    <p>The published year ends on <RecordDate day={source.end}/>. Choose the next year’s dates.</p>
    <div className="yp-fields">
      <label>New year name<input required maxLength={40} value={fields.name} onChange={e=>setFields({...fields,name:e.target.value})}/></label>
      <label>First day<input type="date" required value={fields.start} onChange={e=>setFields({...fields,start:e.target.value})}/></label>
      <label>Last day<input type="date" required value={fields.end} onChange={e=>setFields({...fields,end:e.target.value})}/></label>
    </div>
    <p>We’ll copy the school week and shift terms, assessments and closures. Check the new dates before saving. Students, teacher assignments and locks stay in their original year.</p>
    {error&&<p className="yp-error" role="alert">{error}</p>}
    <div className="yp-actions">
      <button className="button" type="button" onClick={cancel}>Cancel</button>
      <button className="button primary" type="submit">Prepare draft</button>
    </div>
  </form>;
}

export function AcademicPublications(props:Props){
  return <PublicationPanel key={props.workspaceId+props.access} {...props}/>;
}

function PublicationPanel({workspaceId,access,onRefresh}:Props){
  const owner=access==='owner';
  const [history,setHistory]=useState(false);
  const [pages,setPages]=useState<number[]>([]);
  const [editing,setEditing]=useState<EditorState>();
  const [cloning,setCloning]=useState(false);
  const [comment,setComment]=useState({version:0,text:''});
  const [confirm,setConfirm]=useState<{action:Confirm;version:number;revision:number}>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const trigger=useRef<HTMLButtonElement>(null);
  const root=useRef<HTMLDivElement>(null);
  const cursor=pages.at(-1);
  const url=publicationEndpoint+'?'+new URLSearchParams({workspaceId,access})+(cursor?'&before='+cursor:'');
  const resource=useAcademicResource<PublicationData>(url,true);
  const request=useAcademicRequest();
  const data=resource.data;
  if(resource.error)return <AppError message={resource.error} onRetry={resource.reload}/>;
  if(!data)return <AppLoading label="Loading academic calendars…"/>;
  const {draft,current,future,revision,campuses}=data;
  const disabled=busy||resource.loading;
  const version=draft?.version??0;
  const note=comment.version===version?comment.text:'';
  const changed=(snapshot:{revision:number;version:number})=>snapshot.revision!==revision||snapshot.version!==version;
  const staleMessage='The school calendar or assignments changed. Close this view and refresh before continuing.';
  function focusTop(){requestAnimationFrame(()=>root.current?.focus());}
  function edit(calendar:YearCalendar,isFuture:boolean){
    setError('');setNotice('');setCloning(false);
    setEditing({calendar,revision,version,future:isFuture});focusTop();
  }
  function ask(action:Confirm,target:HTMLButtonElement){
    trigger.current=target;setError('');setConfirm({action,version,revision});
  }
  async function write(action:Action,calendar?:YearCalendar){
    if(disabled)return;
    if((editing&&changed(editing))||(confirm&&changed(confirm)))return setError(staleMessage);
    if(action==='return'&&!note.trim())return setError('Tell School Admin what needs to change.');
    const values={version,...(calendar?{calendar}:{}),...((action==='approve'||action==='return')&&note.trim()?{comment:note.trim()}:{})};
    setBusy(true);setError('');setNotice('');
    try{
      await request<PublicationData>(publicationEndpoint,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({workspaceId,access,revision,action,values})});
      setEditing(undefined);setConfirm(undefined);setComment({version:0,text:''});
      setNotice(notices[action]);resource.reload();onRefresh?.();focusTop();
    }catch(e){setError(e instanceof Error?e.message:'Could not save the change. Please try again.');}
    finally{setBusy(false);}
  }
  const hasChanges=draft&&compareCalendars(draft.base,draft.calendar,campuses).length>0;
  const status=draft?.status;
  const returned=status==='draft'&&!!draft?.comment;
  const stage=status==='submitted'?'Awaiting review':status==='approved'?'Approved':draft?.comment?'Changes requested':'Draft';
  const upcoming=draft&&draft.calendar.start>current.end;
  const mode=owner?'Calendar':'Review';
  const closeEditor=()=>{setEditing(undefined);setCloning(false);setError('');focusTop();};
  const currentCalendars=[current,...(future?[future]:[])];
  return <div className="yp-panel" tabIndex={-1} ref={root} data-ph-no-record data-ph-no-capture>
    {!editing&&!cloning&&<div className="yp-toolbar">
      <div className="yp-tabs" role="group" aria-label="Calendar views">
        {[mode,'History'].map((label,index)=><button key={label} type="button" aria-pressed={history===!!index}
          disabled={busy} onClick={()=>{setPages([]);setError('');setHistory(!!index);}}>
          {index?<History size={15}/>:<CalendarDays size={15}/>}{label}
        </button>)}
      </div>
      <button className="button" type="button" disabled={disabled} onClick={()=>{setError('');resource.reload();onRefresh?.();}}>
        <RefreshCw size={15}/>{resource.loading?'Refreshing…':'Refresh'}
      </button>
    </div>}
    {error&&!confirm&&!editing&&<p role="alert" className="yp-error">{error}</p>}
    {history?<PublicationHistory data={data} pages={pages} navigate={setPages} loading={disabled}/>:
    cloning?<CloneForm source={current} open={calendar=>edit(calendar,true)} cancel={closeEditor}/>:
    editing?<Editor publication={{
      initial:editing.calendar,busy:disabled,stale:changed(editing),error:changed(editing)?staleMessage:error,
      cancel:closeEditor,save:calendar=>write('save',calendar),
      validate:calendar=>{
        if(current.end&&editing.future!==(calendar.start>current.end))return editing.future?
          'The new year must start after the current year.':'To create a future year, use Clone year.';
        return publicationError(calendar,current,campuses,future);
      },
    }}/>:<div className="yp-grid">
      <div className="yp-stack">
        {draft?<><section className="yp-card yp-feature">
          <div className="yp-heading">
            <h3>{draft.calendar.name}</h3>
            <span className="yp-tag" data-tone={status==='approved'?'ok':draft.comment&&status==='draft'?'warn':'accent'}>{stage}</span>
          </div>
          <p className="yp-range">{calendarRange(draft.calendar)}</p>
          {draft.stale?<p role="alert" className="yp-error">The published calendar or campuses changed. {owner?'Discard this draft and start again.':'Ask School Admin to create a new draft.'}</p>:
            <p>{status==='approved'?'The coordinator approved this version. Only School Admin can publish it.':
              status==='submitted'?owner?'An Academics staff member must approve this draft before you can publish.':'Check the changes and staffing gaps. Approval lets School Admin publish these exact dates.':
              returned?'Edit and save the draft before sending it back for review.':
              'This draft is private until you send it to Academics for review.'}</p>}
          {draft.comment&&<blockquote><strong>Coordinator feedback</strong>{draft.comment}</blockquote>}
          {owner?<div className="yp-actions">
            {!draft.stale&&status==='draft'&&<>
              {!returned&&<button className="button primary" disabled={disabled||!hasChanges} onClick={()=>write('submit')}><Send size={15}/>Send for review</button>}
              <button className={returned?'button primary':'button'} disabled={disabled} onClick={()=>edit(draft.calendar,!!upcoming)}>Edit draft</button>
            </>}
            {!draft.stale&&status==='approved'&&<button className="button primary" disabled={disabled}
              onClick={e=>ask('publish',e.currentTarget)}>Publish calendar</button>}
            <button type="button" className="text-button yp-discard" disabled={disabled} onClick={e=>ask('discard',e.currentTarget)}>Discard draft</button>
          </div>:status==='submitted'&&!draft.stale&&<div className="yp-review">
            <label>Review comment<textarea rows={2} maxLength={500} placeholder="Required when requesting changes" value={note}
              onChange={e=>{setComment({version,text:e.target.value});setError('');}}/></label>
            <div className="yp-actions">
              <button className="button primary" disabled={disabled} onClick={()=>write('approve')}><CheckCircle2 size={16}/>Approve calendar</button>
              <button className="button" disabled={disabled} onClick={()=>write('return')}>Request changes</button>
            </div>
          </div>}
        </section>
        <CompareCalendar draft={draft} campuses={campuses}/></>:
        <>
          {!owner&&<section className="yp-card yp-feature"><h3>No calendars awaiting review</h3><p>New drafts will appear here when School Admin submits them.</p></section>}
          {currentCalendars.map((year,index)=><section key={index} className={'yp-card'+(!index?' yp-feature':'')}>
            <div className="yp-heading"><h3>{year.name||'Academic year'}</h3><span className="yp-tag" data-tone="ok">{index?'Published next year':'Published'}</span></div>
            <p className="yp-range">{calendarRange(year)}</p>
            <div className="yp-stats">
              <span><strong>{year.terms?.length??0}</strong>Terms</span>
              <span><strong>{year.assessmentPeriods?.length??0}</strong>Assessments</span>
              <span><strong>{year.holidays.length}</strong>{year.holidays.length===1?'School holiday':'School holidays'}</span>
              <span><strong>{year.campusExceptions?.length??0}</strong>Campus exceptions</span>
            </div>
            {index===1&&<p>The calendar is visible. Student and teacher records stay in the current year until rollover.</p>}
            {owner&&<div className="yp-actions">
              {!index&&!future&&<button className="button primary" disabled={disabled||!current.end} onClick={()=>{setError('');setCloning(true);focusTop();}}><CopyPlus size={16}/>Clone year</button>}
              <button className="button" disabled={disabled} onClick={()=>edit(year,!!index)}>{index?'Edit next calendar':'Edit calendar'}</button>
              {!!index&&data.canActivate&&<button className="button primary" disabled={disabled} onClick={e=>ask('activate',e.currentTarget)}>Start academic year</button>}
            </div>}
            <CalendarDetails year={year} campuses={campuses}/>
          </section>)}
          {owner&&<p className="yp-guide">To change holidays or close a campus, choose Edit calendar. A separate staff member with the Academics role must review any changes before you publish.</p>}
        </>}
      </div>
      <StaffingCheck data={data}/>
    </div>}
    {confirm&&<Modal title={confirmation[confirm.action][0]} eyebrow="" returnFocus={trigger} closeOnBackdrop={false}
      onClose={()=>{if(!busy){setError('');setConfirm(undefined);}}}>
      <div className="modal-body yp-confirm">
        <strong>{(draft?.calendar??future)?.name}</strong>
        <p>{confirmation[confirm.action][1]}</p>
        {confirm.action==='publish'&&upcoming&&<p>This will not start the new year or promote students.</p>}
        {(changed(confirm)||error)&&<p className="yp-error" role="alert">{changed(confirm)?staleMessage:error}</p>}
        <div className="yp-actions">
          <button className="button" disabled={busy} onClick={()=>{setConfirm(undefined);setError('');}}>Cancel</button>
          <button className="button primary" disabled={disabled||changed(confirm)} onClick={()=>write(confirm.action)}>{confirmation[confirm.action][0]}</button>
        </div>
      </div>
    </Modal>}
    <AppToast message={notice}/>
  </div>;
}
