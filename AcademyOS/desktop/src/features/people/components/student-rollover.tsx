'use client';

import {useState,useRef,useMemo} from 'react';
import {ArrowRight,GraduationCap,History} from 'lucide-react';
import {useHydrated} from '@/shared/ui/mac-entry';
import {Modal} from '@/shared/ui/primitives';
import {RecordDate,RecordTime} from '@/shared/ui/record-facts';
import {academicRequest} from '@/shared/hooks/use-academic-resource';
import {destinations,labels,nextYear,rolloverPath,seatProblems,suggest,
  type Batch,type Choice,type Decision,type Operation,type Register,type Review,type Year} from '../lib/student-rollover';
import './student-rollover.css';

type Props={workspaceId:string;access:'owner'|'staff';sample?:Register;disabled?:boolean;onApplied?:()=>void|Promise<void>};
const verbs={preview:'Saved preview',approve:'Approved',apply:'Applied',cancel:'Cancelled'};
const decisions=Object.keys(labels) as Decision[];
const pageSize=30;

export function StudentRollover({workspaceId,access,sample,disabled,onApplied}:Props) {
  const hydrated=useHydrated();
  const [open,setOpen]=useState(false);
  const [data,setData]=useState<Register>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const [history,setHistory]=useState<Review>();
  const [confirm,setConfirm]=useState<Exclude<Operation,'preview'>>();
  const [version,setVersion]=useState(0);
  const [demo,setDemo]=useState<Register>();
  const trigger=useRef<HTMLButtonElement>(null);
  const url=rolloverPath+'?'+new URLSearchParams({workspaceId,access});
  const loading=useRef(false);
  async function load(batchId?:string) {
    if(loading.current)return;
    loading.current=true;setBusy(true);setError('');setHistory(undefined);setMessage('');setConfirm(undefined);
    try {
      if(batchId) {
        const batch=sample ? demo?.history.find(b=>b.id===batchId) as Review : await academicRequest<Review>(url+'&batchId='+batchId);
        setHistory(batch);
      } else {
        setData(sample?demo??sample:await academicRequest<Register>(url));setVersion(n=>n+1);
      }
    } catch(e){setData(undefined);setError(e instanceof Error?e.message:'Could not load rollover.')}
    finally{loading.current=false;setBusy(false)}
  }
  function simulate(record:Register,action:Operation,plan?:Year & {rows:Choice[]}):Register {
    const event={name:'Sample registrar',at:new Date().toISOString(),action};
    if(plan){
      const rows=plan.rows.map((r,i)=>({...record.students[i],...r,destination:r.destinationId?{...record.classes.find(c=>c.id===r.destinationId)!,year:plan.name}:null}));
      return {...record,pending:{...plan,rows,priorYear:record.academic.name,id:crypto.randomUUID(),status:'preview',count:rows.length,events:[event]}};
    }
    const batch=record.pending!;
    const events=[...batch.events,event];
    if(action==='approve'&&record.today<batch.start)return {...record,pending:{...batch,status:'approved',events}};
    const applied=action!=='cancel';
    if(action==='approve')events.push({...event,action:'apply'});
    const finished:Review={...batch,events,status:applied?'applied':'cancelled'};
    const students=batch.rows.flatMap(({studentId,name,admissionNo,rte,destination})=>destination?
      [{studentId,name,admissionNo,rte,source:destination,sourceId:destination.id}]:[]);
    return {...record,pending:null,history:[finished,...record.history],
      ...(applied?{academic:{name:batch.name,start:batch.start,end:batch.end},students}: {})};
  }
  async function write(action:Operation,plan?:Year & {rows:Choice[]}) {
    if(!data||loading.current)return;
    loading.current=true;setBusy(true);setError('');setMessage('');
    let saved=false;
    try {
      let next:Register;
      if(sample){next=simulate(data,action,plan);setDemo(next)}
      else {
        const result=await academicRequest<{status:Batch['status']}>(rolloverPath,{method:'POST',
          headers:{'Content-Type':'application/json'},body:JSON.stringify({
            workspaceId,access,revision:data.revision,action,payload:plan??{batchId:data.pending?.id,startNow:due},
          })});
        saved=true;
        if(result.status==='applied')await onApplied?.();
        next=await academicRequest<Register>(url);
      }
      setData(next);setVersion(n=>n+1);setConfirm(undefined);
      setMessage(action==='preview'?'Preview saved. Current classes are unchanged.':action==='cancel'?'Batch cancelled. No placements changed.':
        next.pending?'Approved. Return on the start date to apply this batch.':'Rollover complete. The new year is active.');
    }catch(e){
      setConfirm(undefined);
      if(saved)setData(undefined);
      setError(saved?'Saved. Reload to check the updated register.':e instanceof Error?e.message:'Could not save the batch.');
    }finally{setBusy(false);loading.current=false}
  }
  const batch=history??data?.pending;
  const due=!!batch&&!!data&&batch.start<=data.today;
  const published=data?.publishedYear;
  const mismatched=!!batch&&!!published&&(batch.name!==published.name||batch.start!==published.start||batch.end!==published.end);
  const needsCalendar=!history&&!sample&&!!batch&&(published===null||mismatched);
  const blocked=busy||!!data?.blocker||(needsCalendar&&due);
  return <>
    <button type="button" className="button rollover-open" ref={trigger} disabled={disabled||!hydrated}
      onClick={()=>{setOpen(true);setData(undefined);void load()}}>
      <GraduationCap size={17} aria-hidden="true"/>Student promotion &amp; rollover
    </button>
    {open&&<Modal title="Student promotion & rollover" eyebrow={sample?'Sample school':'Academic year'}
      wide className="rollover-dialog" returnFocus={trigger} closeOnBackdrop={false}
      onClose={()=>{if(!busy)setOpen(false)}}>
      <div className="rollover" data-ph-no-capture data-ph-no-record aria-busy={busy}>
        {sample&&<p className="ro-note">Practice with sample students on the first day of the next school year. Changes stay in this preview.</p>}
        {busy&&<p role="status">Checking school records…</p>}
        {error&&<div role="alert" className="ro-warning">{error} <button type="button" className="text-button" onClick={()=>void load()}>Reload</button></div>}
        {message&&<p role="status" className="ro-note">{message}</p>}
        {data&&<>
          {!history&&data.blocker&&<p className="ro-warning" role="alert">{data.blocker}</p>}
          {batch?<div className="ro-stack">
            <div className="ro-heading">
              <div><h3>{batch.priorYear} <ArrowRight size={16} aria-hidden="true"/> {batch.name}</h3>
                <p><RecordDate day={batch.start}/> to <RecordDate day={batch.end}/></p></div>
              <strong className="ro-state">{batch.status==='preview'?'Awaiting approval':batch.status}</strong>
            </div>
            {needsCalendar&&<p className="ro-warning" role="alert">{mismatched?
              'This batch differs from the published calendar. Cancel it and create a new preview with the published dates, or ask School Admin to correct the calendar.':
              'School Admin must publish a matching calendar before you can start this year.'}</p>}
            <Summary rows={batch.rows}/>
            <ReviewRows key={batch.id} batch={batch}/>
            <ul className="ro-log">{batch.events.map((event,i)=><li key={i}>{verbs[event.action]} by {event.name}
              <span><RecordTime at={event.at} timezone={data.timezone||'UTC'}/> {data.timezone?'school time':'UTC'}</span></li>)}</ul>
            {history?<button type="button" className="button" onClick={()=>setHistory(undefined)}>Back to rollover</button>
            :confirm?<div className="ro-confirm">
              <strong>{confirm==='cancel'?'Cancel this batch?':due?'Start '+batch.name+' and update '+batch.count+' student records?':'Approve this preview for '+batch.name+'?'}</strong>
              <p>{confirm==='cancel'?'No class changes will be made. The cancelled preview stays in history.':
                due?'This changes the whole school immediately. Previous placements and reports stay in history.':'Current classes stay in place until an authorized staff member applies this batch.'}</p>
              {confirm!=='cancel'&&due&&<p>Locked terms and assessments will stay read-only. Ask the School Admin to reopen any that need corrections before starting the new year.</p>}
              {confirm!=='cancel'&&due&&<p>Teaching groups and electives will be archived. Students who stay on the same campus keep their houses.</p>}
              <div className="ro-buttons">
                <button type="button" className="button" disabled={busy} onClick={()=>setConfirm(undefined)}>Go back</button>
                <button type="button" className="button primary" disabled={busy} onClick={()=>void write(confirm)}>
                  {confirm==='cancel'?'Confirm cancellation':due?'Confirm and start year':'Confirm approval'}</button>
              </div>
            </div>:<>
              {batch.status==='approved'&&!due&&<p>Return on <RecordDate day={batch.start}/> to start the new year. Nothing will change automatically.</p>}
              <div className="ro-buttons">
                <button type="button" className="button" disabled={busy} onClick={()=>setConfirm('cancel')}>Cancel batch</button>
                {batch.status==='preview'?<button type="button" className="button primary" disabled={blocked}
                  onClick={()=>setConfirm('approve')}>{due?'Approve & start year':'Approve batch'}</button>
                :due&&<button type="button" className="button primary" disabled={blocked} onClick={()=>setConfirm('apply')}>Apply rollover</button>}
              </div>
            </>}
          </div>:data.students.length?<Planner key={version} data={data} busy={busy} preview={plan=>void write('preview',plan)}/>
            :<p>Assign enrolled students to classes before planning a rollover.</p>}
          {!history&&data.history.length>0&&<div className="ro-history">
            <h3><History size={16} aria-hidden="true"/> Batch history</h3>
            {data.history.map(item=><button key={item.id} type="button" disabled={busy} onClick={()=>void load(item.id)}>
              <span>{item.priorYear} to {item.name} · {item.count} students</span><strong>{item.status}</strong>
            </button>)}
          </div>}
        </>}
      </div>
    </Modal>}
  </>;
}

function Summary({rows}:{rows:Choice[]}) {
  return <dl className="ro-stats">{decisions.map(action=><div key={action}>
    <dt>{labels[action]}</dt><dd>{rows.filter(row=>row.action===action).length}</dd>
  </div>)}</dl>;
}

function Pages({page,total,setPage}:{page:number;total:number;setPage:(n:number)=>void}) {
  return total>pageSize?<div className="ro-buttons">
    <button type="button" className="button" disabled={!page} onClick={()=>setPage(page-1)}>Previous</button>
    <span>{page*pageSize+1}–{Math.min(total,(page+1)*pageSize)} of {total}</span>
    <button type="button" className="button" disabled={(page+1)*pageSize>=total} onClick={()=>setPage(page+1)}>Next</button>
  </div>:null;
}
function ReviewRows({batch}:{batch:Review}) {
  const [page,setPage]=useState(0);
  return <>
    <div className="ro-list" key={page}>{batch.rows.slice(page*pageSize,(page+1)*pageSize).map(row=><div className="ro-row" key={row.studentId}>
      <div><strong>{row.name}</strong><small>{row.admissionNo}{row.rte?' · RTE':''}</small></div>
      <div><small>From</small>{row.source?.name}<small>{row.source?.campus}</small></div>
      <div><strong>{labels[row.action]}</strong><small>{row.destination?'To '+row.destination.name+' · '+row.destination.campus:'Leaves the active roster'}</small></div>
    </div>)}</div>
    <Pages page={page} total={batch.rows.length} setPage={setPage}/>
  </>;
}

function Planner({data,busy,preview}:{data:Register;busy:boolean;preview:(value:Year & {rows:Choice[]})=>void}) {
  const [year,setYear]=useState(()=>data.publishedYear??nextYear(data.academic));
  const [rows,setRows]=useState(()=>{
    const defaults=new Map<string,Choice>();
    return data.students.map(s=>{
      const choice=defaults.get(s.sourceId)??suggest(s,data.classes,'promote');
      defaults.set(s.sourceId,choice);
      return {...choice,studentId:s.studentId};
    });
  });
  const [group,setGroup]=useState('');
  const [query,setQuery]=useState('');
  const [page,setPage]=useState(0);
  const [bulk,setBulk]=useState<Decision>('promote');
  const [target,setTarget]=useState('');
  const {classes,students}=data;
  const occupied=new Set(students.map(s=>s.sourceId));
  const filtered=students.map((s,i)=>({s,i})).filter(({s})=>(!group||group===s.sourceId)&&
    (s.name+' '+s.admissionNo).toLowerCase().includes(query.trim().toLowerCase()));
  const problems=useMemo(()=>seatProblems(classes,students,rows),[classes,students,rows]);
  const dateError=!year.name.trim()||year.name.trim().toLowerCase()===data.academic.name.trim().toLowerCase()||
    !year.start||year.start<=data.academic.end||!year.end||year.end<=year.start||year.end<data.today;
  const source=classes.find(c=>c.id===group);
  const options=destinations(classes,source??null,bulk);
  function change(i:number,patch:Partial<Choice>){
    setRows(previous=>previous.map((r,index)=>i===index?{...r,...patch}:r));
  }
  function bulkChange(){
    const destinationId=bulk==='graduate'?null:bulk==='retain'?group:target;
    setRows(previous=>previous.map(r=>r.sourceId===group?{...r,action:bulk,destinationId}:r));
    setQuery('');setPage(0);
  }
  return <div className="ro-stack">
    <div><h3>Plan the next year</h3><p>{data.academic.name} ends on <RecordDate day={data.academic.end}/>. Review all {students.length} students before approval.</p>
      {data.publishedYear?<p>The year name and dates come from the published school calendar.</p>:
        data.publishedYear===null&&<p>Before starting the new year, ask School Admin to publish a calendar with the same year name and dates.</p>}</div>
    <div className="ro-dates">
      <label>New academic year<input readOnly={!!data.publishedYear} maxLength={40} value={year.name} onChange={e=>setYear({...year,name:e.target.value})}/></label>
      <label>Starts on<input readOnly={!!data.publishedYear} type="date" min={nextYear(data.academic).start} value={year.start} onChange={e=>setYear({...year,start:e.target.value})}/></label>
      <label>Ends on<input readOnly={!!data.publishedYear} type="date" min={year.start} value={year.end} onChange={e=>setYear({...year,end:e.target.value})}/></label>
    </div>
    {dateError&&<p role="alert" className="ro-warning">Give the next year a new name and dates after the current year.</p>}
    <p>Grades and subjects carry forward. The published calendar sets working days and holidays. Students keep their general or RTE seat category.</p>
    <Summary rows={rows}/>
    <div className="ro-filters">
      <label>Current class<select aria-label="Current class" value={group} onChange={e=>{setGroup(e.target.value);setTarget('');setQuery('');setPage(0)}}>
        <option value="">All classes</option>
        {classes.filter(c=>occupied.has(c.id)).map(c=><option key={c.id} value={c.id}>{c.name} · {c.campus}</option>)}
      </select></label>
      <label>Find a student<input type="search" value={query} placeholder="Name or admission number" onChange={e=>{setQuery(e.target.value);setPage(0)}}/></label>
    </div>
    {source&&!query?<div className="ro-bulk">
      <label>Whole class<select aria-label="Whole class" value={bulk} onChange={e=>{setBulk(e.target.value as Decision);setTarget('')}}>
        {decisions.map(a=><option value={a} key={a}>{labels[a]}</option>)}
      </select></label>
      {(bulk==='promote'||bulk==='transfer')&&<label>Destination<select aria-label="Destination" value={target} onChange={e=>setTarget(e.target.value)}>
        <option value="">{options.length?'Choose a class':'No matching classes'}</option>
        {options.map(c=><option value={c.id} key={c.id}>{c.name} · {c.campus}</option>)}
      </select></label>}
      <button type="button" className="button" disabled={busy||((bulk==='promote'||bulk==='transfer')&&!target)} onClick={bulkChange}>
        Set for all {filtered.length}
      </button>
    </div>:<p>Choose a current class to update it in bulk. Promote moves up one grade. Transfer changes class within the same grade.</p>}
    <div className="ro-list" key={group+':'+page}>
      {filtered.slice(page*pageSize,(page+1)*pageSize).map(({s,i})=>{
        const row=rows[i];
        const choices=destinations(classes,s.source,row.action);
        return <div className="ro-row" key={s.studentId}>
          <div><strong>{s.name}</strong><small>{s.admissionNo}{s.rte?' · RTE':''}</small><small>{s.source?.name} · {s.source?.campus}</small></div>
          <label>Outcome<select aria-label={'Outcome for '+s.name} value={row.action}
            onChange={e=>change(i,suggest(s,classes,e.target.value as Decision))}>
            {decisions.map(a=><option key={a} value={a}>{labels[a]}</option>)}
          </select></label>
          {row.action==='graduate'?<span>Leaves the active roster</span>:row.action==='retain'?<span>Stays in {s.source?.name}</span>
          :<label>Next class<select aria-label={'Next class for '+s.name} value={row.destinationId??''}
            aria-invalid={!row.destinationId} onChange={e=>change(i,{destinationId:e.target.value||null})}>
            <option value="">{choices.length?'Choose a class':'No matching classes'}</option>
            {choices.map(c=><option value={c.id} key={c.id}>{c.name} · {c.campus}</option>)}
          </select>{!choices.length&&<small>Add a class in Classes &amp; rosters or choose another outcome.</small>}</label>}
        </div>;
      })}
      {!filtered.length&&<p>No students match this search.</p>}
    </div>
    <Pages page={page} total={filtered.length} setPage={setPage}/>
    {problems.length>0&&<div role="status" className="ro-warning">{problems.map(text=><div key={text}>{text}</div>)}</div>}
    <div className="ro-buttons"><button type="button" className="button primary"
      disabled={busy||!!data.blocker||!!problems.length||dateError}
      onClick={()=>preview({...year,name:year.name.trim(),rows})}>Save preview for approval <ArrowRight size={16} aria-hidden="true"/></button></div>
  </div>;
}
