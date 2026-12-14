'use client';

import {RecordFacts,RecordDate} from '@/shared/ui/record-facts';
import { AppLoading } from '@/shared/ui/workspace-data';
import {useEffect,useState,type FormEvent} from 'react';
import {
  probationActions,probationFilters,probationStatus,
  type ProbationAction,type ProbationFilter,type ProbationPage,type ProbationRecord,
} from '@/features/hr/lib/hr-probation';
import {Pagination} from '@/shared/ui/pagination';
import {Badge,Field,Modal} from '@/shared/ui/primitives';
import {academicRequest,useAcademicResource} from '@/shared/hooks/use-academic-resource';
import '@/shared/styles/department-surface.css';

const endpoint='/api/staff/hr/probation';
const savedMessages={schedule:'Review date saved.',extend:'Probation extended.',confirm:'Probation confirmed.'};
const historyLabels={schedule:'Review date set',extend:'Probation extended',confirm:'Probation confirmed'};

export function HrProbation({workspaceId,refresh}:{workspaceId:string;refresh:number}) {
  const [filter,setFilter]=useState<ProbationFilter>('open');
  const [campus,setCampus]=useState('');
  const [campuses,setCampuses]=useState<ProbationPage['campuses']>([]);
  const [page,setPage]=useState(0);
  const [editing,setEditing]=useState<ProbationRecord>();
  const [message,setMessage]=useState('');
  const params=new URLSearchParams({workspaceId,filter,page:String(page)});
  if(campus) params.set('campus',campus);
  const {data,error,loading,reload}=useAcademicResource<ProbationPage>(endpoint+'?'+params,true);

  useEffect(()=>{if(refresh>0)reload()},[refresh,reload]);
  useEffect(()=>{if(data)setCampuses(data.campuses)},[data]);

  function resetList() {
    setPage(0);
    setMessage('');
  }

  return <section id="hr-probation" className="arts-assets" aria-labelledby="hr-probation-title">
    <header className="arts-assets-heading">
      <div><h2 id="hr-probation-title">Probation reviews</h2><p>Schedule reviews and record the outcome for new hires.</p></div>
      <button type="button" className="button" disabled={loading} onClick={reload}>Refresh</button>
    </header>
    {!!data?.campuses.length&&<RecordFacts items={[['Overdue reviews',data.overdue],['Due within 14 days',data.dueSoon]]}/>}
    <div className="arts-assets-filters">
      <select aria-label="Probation status" value={filter} onChange={event=>{
        setFilter(event.target.value as ProbationFilter);resetList();
      }}>
        {Object.entries(probationFilters).map(([value,label])=><option key={value} value={value}>{label}</option>)}
      </select>
      {(campuses.length>1||campus)&&<select aria-label="Probation campus" value={campus}
        onChange={event=>{setCampus(event.target.value);resetList()}}>
        <option value="">All assigned campuses</option>
        {campuses.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
      </select>}
    </div>
    {message&&<p className="arts-assets-message" role="status">{message}</p>}
    {loading&&!data&&<AppLoading label="Loading probation reviews…"/>}
    {error&&<p className="error" role="alert">{error}{' '}
      <button type="button" className="text-button" onClick={()=>{setCampus('');resetList();reload()}}>Reload reviews</button></p>}
    {data&&!data.records.length&&<div className="arts-assets-message">
      {!data.campuses.length?'Ask your School Admin to assign you to a campus.'
        :page>0?'No more reviews on this page.'
        :filter==='attention'?'No reviews are due within the next 14 days or overdue.'
        :filter==='confirmed'?'No probation confirmations for the selected campuses.'
        :<>No open probation reviews. <a className="text-button" href="#hr-onboarding">Set a hire’s joining date in Onboarding</a></>}
    </div>}
    {!!data?.records.length&&<ul className="arts-assets-list" aria-label="Probation reviews">
      {data.records.map(record=>{
        const status=probationStatus[record.status];
        const actionLabel=record.status==='confirmed'?'View review':record.dueOn?'Manage review':'Set review date';
        return <li key={record.id} className="arts-asset-row">
          <div className="arts-asset-main">
            <h3>{record.name}</h3>
            <RecordFacts items={[
              ['Position',record.job],['Campus',record.campus],
              ['Joining date',record.joiningOn?<RecordDate key="joined" day={record.joiningOn}/>:<a className="text-button" href="#hr-onboarding">Add a joining date in Onboarding</a>],
              ['Review date',record.dueOn&&<RecordDate key="due" day={record.dueOn}/>],
            ]}/>
          </div>
          <div className="arts-asset-controls">
            <Badge tone={status.tone}>{status.label}</Badge>
            <button type="button" className="button" onClick={()=>setEditing(record)}
              aria-label={actionLabel+' for '+record.name}>
              {actionLabel}
            </button>
          </div>
        </li>;
      })}
    </ul>}
    <Pagination page={page} hasMore={data?.hasMore} loading={loading} onChange={setPage}/>
    {editing&&data&&<ProbationEditor workspaceId={workspaceId} record={editing} today={data.today}
      onClose={()=>setEditing(undefined)} onReload={()=>{setEditing(undefined);reload()}} onSaved={action=>{
        setEditing(undefined);setPage(0);setMessage(savedMessages[action]);reload();
      }}/>}
  </section>;
}

function ProbationEditor({workspaceId,record,today,onClose,onSaved,onReload}:{
  workspaceId:string;record:ProbationRecord;today:string;onClose:()=>void;
  onSaved:(action:ProbationAction)=>void;onReload:()=>void;
}) {
  const [action,setAction]=useState<ProbationAction>('schedule');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const editable=record.status!=='confirmed'&&!!record.joiningOn;
  const canReview=!!record.dueOn&&!!record.joiningOn&&record.joiningOn<=today;
  const dismiss=()=>{if(!busy)onClose()};

  async function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(busy||!editable)return;
    const fields=new FormData(event.currentTarget);
    setBusy(true);setError('');
    try {
      await academicRequest(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({
          workspaceId,id:record.id,revision:record.revision,joiningOn:record.joiningOn,action,
          dueOn:fields.get('dueOn')||null,note:String(fields.get('note')??''),
        })});
      onSaved(action);
    } catch(caught) {
      setError(caught instanceof Error?caught.message:'Could not save this review.');
    } finally {setBusy(false)}
  }

  return <Modal title="Probation review" className="arts-asset-editor" onClose={dismiss} closeOnBackdrop={!busy}>
    <form className="modal-body" onSubmit={save}>
      <fieldset disabled={busy}>
        <RecordFacts items={[
          ['Staff member',record.name],['Position',record.job],['Campus',record.campus],
          ['Joining date',record.joiningOn&&<RecordDate key="joined" day={record.joiningOn}/>],
          ['Review date',record.dueOn&&<RecordDate key="due" day={record.dueOn}/>],
        ]}/>
        {editable&&<>
          {canReview&&<Field label="Review action"><select value={action} onChange={event=>{
            setAction(event.target.value as ProbationAction);setError('');
          }}>
            {Object.entries(probationActions).map(([value,label])=><option key={value} value={value}>{label}</option>)}
          </select></Field>}
          {action!=='confirm'&&<Field label={action==='extend'?'New review date':'Review date'}>
            <input key={action} type="date" name="dueOn" required min={record.joiningOn??undefined}
              defaultValue={action==='schedule'?record.dueOn??'':''}/>
          </Field>}
          {action!=='schedule'&&<Field label={action==='extend'?'Reason for extension':'Review note (optional)'}>
            <textarea key={action} name="note" rows={3} required={action==='extend'} maxLength={500}/>
          </Field>}
        </>}
        {!editable&&record.status!=='confirmed'&&<p className="arts-asset-context">
          Set a joining date in Onboarding before updating this review.
        </p>}
        {!!record.history.length&&<details>
          <summary>Recent review history</summary>
          <ul className="arts-assets-list">
            {record.history.map(item=><li key={item.revision} className="arts-asset-row">
              <div className="arts-asset-main">
                <h3>{historyLabels[item.action]}</h3>
                <RecordFacts items={[
                  ['Recorded on',<RecordDate key="date" day={item.date}/>],
                  ['Review date',item.action!=='confirm'&&<RecordDate key="due" day={item.dueOn}/>],
                  ['Review note',item.note],
                ]}/>
              </div>
            </li>)}
          </ul>
        </details>}
      </fieldset>
      {error&&<p className="error" role="alert">{error}{' '}
        <button type="button" className="text-button" onClick={onReload}>Reload review</button></p>}
      <div className="arts-asset-form-actions">
        <button type="button" className="button" disabled={busy} onClick={dismiss}>{editable?'Cancel':'Close'}</button>
        {editable&&<button type="submit" className="button primary" disabled={busy}>
          {busy?'Saving…':action==='schedule'?'Save review date':probationActions[action]}
        </button>}
      </div>
    </form>
  </Modal>;
}
