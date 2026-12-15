'use client';

import {useId,useState,type FormEvent} from 'react';
import {ArrowRight,CalendarDays} from 'lucide-react';
import {transferPath,transferReasonLimit,type EnrolmentHistory,type Placement} from '../lib/student-transfers';
import {academicRequest,useAcademicResource} from '@/shared/hooks/use-academic-resource';
import {Badge,Field} from '@/shared/ui/primitives';
import {RecordDate,RecordFacts} from '@/shared/ui/record-facts';
import {SchoolTimestamp} from '@/shared/ui/school-timestamp';
import {AppLoading} from '@/shared/ui/workspace-data';

type Props={workspaceId:string;studentId:string;onSaved:()=>void};
const dateFormat=new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
const dateLabel=(day:string)=>dateFormat.format(new Date(day));
const label=(place:Placement)=>place.name+' · '+place.campus;

export function StudentTransfers(props:Props) {
  const [open,setOpen]=useState(false);
  const heading=useId(),panel=useId();
  return <section aria-labelledby={heading}>
    <div className="student-identity-heading">
      <h3 id={heading}>Enrolment history</h3>
      <button className="button" type="button" aria-expanded={open} aria-controls={panel}
        onClick={()=>setOpen(!open)}>{open?'Hide transfers':'History & transfers'}</button>
    </div>
    <div id={panel} hidden={!open}>{open && <TransferPanel {...props}/>}</div>
  </section>;
}

type Change={cancelId:string}|{source:string;destination:string;effectiveOn:string;reason:string};

function TransferPanel({workspaceId,studentId,onSaved}:Props) {
  const resource=useAcademicResource<EnrolmentHistory>(transferPath+'?'+new URLSearchParams({workspaceId,studentId}));
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const [confirmCancel,setConfirmCancel]=useState<string>();
  const data=resource.data;
  function reload() {setError('');setConfirmCancel(undefined);resource.reload()}
  async function save(change:Change) {
    if (!data || busy) return;
    setBusy(true);setMessage('');setError('');
    try {
      await academicRequest(transferPath,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({workspaceId,studentId,revision:data.revision,...change})});
      setMessage('cancelId' in change ? 'Transfer cancelled. The seat is available again.'
        : change.effectiveOn===data.today ? 'Student transferred.' : 'Transfer scheduled. The destination seat is reserved.');
      reload();onSaved();
    } catch (e) {setError(e instanceof Error?e.message:'Could not save the transfer.')}
    finally {setBusy(false)}
  }
  return <div className="student-transfers">
    {resource.loading && <AppLoading label="Loading enrolment history…"/>}
    {message && <p role="status">{message}</p>}
    {(resource.error || error) && <p role="alert" className="error">{resource.error || error}{' '}
      <button type="button" className="text-button" onClick={reload}>Reload history</button>
    </p>}
    {data && <>
      {data.placements.map((place,i)=><div className="transfer-current" key={i}>
        <div>
          <span className="student-register-meta">Academic year {place.year}<br/>{place.startsOn?'From '+dateLabel(place.startsOn):'Start date unknown'}
            {place.endsOn?' until '+dateLabel(place.endsOn):' to present'}</span>
          <strong>{label(place)}</strong>
        </div>
        {place.mergedFrom && <Badge tone="neutral">Merged from {place.mergedFrom}</Badge>}
        {!place.endsOn && <Badge tone="neutral">Current · {data.rte?'RTE':'General'}</Badge>}
      </div>)}
      {!data.current && <p>Assign the student to a class before transferring them.</p>}
      {data.pending && !data.history.some(t=>!t.cancelledAt && !t.appliedAt) &&
        <p>A transfer is pending. Contact a staff member assigned to both campuses.</p>}
      {data.current && !data.pending && <TransferForm key={data.revision} data={data} current={data.current} busy={busy} save={save}/>}
      {data.history.length ? <ol className="transfer-history">
        {data.history.map(t=>{
          const pending=!t.cancelledAt && !t.appliedAt;
          return <li key={t.id}>
            <div className="student-identity-heading">
              <strong><CalendarDays size={15} aria-hidden/> {t.cancelledAt?'Planned for':'Effective'} {dateLabel(t.effectiveOn)}</strong>
              <Badge tone={pending?'sand':'neutral'}>{pending?'Scheduled':t.cancelledAt?'Cancelled':'Transferred'}</Badge>
            </div>
            <div className="transfer-path"><span>{label(t.source)}</span>
              <ArrowRight size={16} aria-label="to"/><span>{label(t.destination)}</span></div>
            <RecordFacts items={[
              ['Merged from',t.mergedFrom],
              ['Academic year',t.source.year],
              ['Reason for transfer',t.reason],
              ['Requested by',t.requestedBy],
              ['Requested',<SchoolTimestamp at={t.requestedAt}/>],
              ['Transfer recorded',t.appliedAt&&<SchoolTimestamp at={t.appliedAt}/>],
              ['Cancelled by',t.cancelledAt&&t.cancelledBy],
              ['Cancelled',t.cancelledAt&&<SchoolTimestamp at={t.cancelledAt}/>],
            ]}/>
            {pending && (confirmCancel===t.id ? <div className="student-register-controls">
              <p>Release the reserved seat and keep the current placement?</p>
              <button type="button" className="button" disabled={busy} onClick={()=>setConfirmCancel(undefined)}>Keep transfer</button>
              <button type="button" className="button primary" disabled={busy} onClick={()=>save({cancelId:t.id})}>Confirm cancellation</button>
            </div> : <button className="text-button" type="button" onClick={()=>setConfirmCancel(t.id)}>Cancel transfer</button>)}
          </li>;
        })}
      </ol> : <p className="student-register-meta">No transfers recorded at your assigned campuses.</p>}
    </>}
  </div>;
}

function TransferForm({data,current,busy,save}:{data:EnrolmentHistory;current:Placement;busy:boolean;save:(change:Change)=>void}) {
  const [show,setShow]=useState(false);
  const [campus,setCampus]=useState('');
  const [destination,setDestination]=useState('');
  const [reason,setReason]=useState('');
  const earliest=data.yearStart && data.yearStart>data.today ? data.yearStart : data.today;
  const [day,setDay]=useState(earliest);
  const campuses=new Map(data.destinations.map(d=>[d.campusId,d.campus]));
  const selected=data.destinations.find(d=>d.id===destination && d.campusId===campus);
  if (!campuses.size) return <p>No other sections for this grade at your assigned campuses.</p>;
  if (data.yearEnd && data.yearEnd<earliest) return <p>This academic year has ended.</p>;
  if (!show) return <button type="button" className="button" onClick={()=>setShow(true)}>Transfer student</button>;
  function submit(event:FormEvent) {
    event.preventDefault();
    if (selected?.available && reason.trim()) save({source:current.id,destination,effectiveOn:day,reason:reason.trim()});
  }
  return <form className="transfer-form" onSubmit={submit}>
    <div className="student-register-controls">
      <Field label="Destination campus">
        <select required value={campus} disabled={busy} onChange={e=>{setCampus(e.target.value);setDestination('')}}>
          <option value="">Choose campus</option>
          {[...campuses].map(([id,name])=><option key={id} value={id}>{name}</option>)}
        </select>
      </Field>
      <Field label="Destination section">
        <select required value={destination} disabled={!campus || busy} onChange={e=>setDestination(e.target.value)}>
          <option value="">Choose section</option>
          {data.destinations.filter(d=>d.campusId===campus).map(d=><option key={d.id} value={d.id} disabled={!d.available}>
            {d.name} · {!d.available ? (data.rte?'No RTE seats':'No general seats') : d.capacity===null ? 'Capacity not set' : d.available+' available'}
          </option>)}
        </select>
      </Field>
    </div>
    <Field label="Effective date">
      <input type="date" required value={day} min={earliest} max={data.yearEnd ?? undefined} disabled={busy}
        onChange={e=>setDay(e.target.value)}/>
    </Field>
    <Field label="Reason for transfer">
      <input required maxLength={transferReasonLimit} disabled={busy} value={reason} placeholder="Why is this student moving?"
        onChange={e=>setReason(e.target.value)}/>
    </Field>
    <p className="student-register-meta">{day===data.today?'The roster changes immediately.':
      'The seat is reserved now. The student stays in the current class until the effective date.'}</p>
    <div className="student-register-controls">
      <button type="button" className="button" disabled={busy} onClick={()=>setShow(false)}>Cancel</button>
      <button type="submit" className="button primary" disabled={busy || !selected?.available || !reason.trim()}>
        {busy?'Saving…':day===data.today?'Confirm transfer':'Schedule transfer'}
      </button>
    </div>
  </form>;
}
