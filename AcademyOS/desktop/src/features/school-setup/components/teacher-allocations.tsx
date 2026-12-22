'use client';

import {useEffect,useRef,useState} from 'react';
import {AlertCircle,CalendarDays,CheckCircle2,ChevronDown,Plus,RefreshCw,Search,UsersRound} from 'lucide-react';
import {useAcademicRequest,useAcademicResource} from '@/shared/hooks/use-academic-resource';
import {AppEmpty,AppError,AppLoading,AppToast} from '@/shared/ui/workspace-data';
import {RecordDate} from '@/shared/ui/record-facts';
import {schoolClassName} from '../lib/classes';
import {subjectsForGrade} from '../lib/subject-profiles';
import type {SchoolClass,State} from '../lib/model';
import {allocationEndpoint,eligibleTeachers,type Allocation,type AllocationData,type AllocationWrite} from '../lib/teacher-allocations';
import {AllocationEditor,coversDay,type EditAllocation} from './allocation-editor';
import {AllocationHistory,AssignmentDates,TeacherWorkload} from './allocation-reports';
import './teacher-allocations.css';

const views=['Classes','Workload','History'] as const;
type Scope={state:State;data:AllocationData;disabled:boolean;
  open:(target:HTMLButtonElement,group:SchoolClass,subject:string,previous?:Allocation,end?:boolean)=>void};

function ClassCoverage({state,data,disabled,open}:Scope) {
  const [campus,setCampus]=useState('');
  const [gaps,setGaps]=useState(false);
  const [query,setQuery]=useState('');
  const [chosen,setChosen]=useState<string|null>(null);
  const names=new Map(state.members.map(m=>[m.id,m.name]));
  const campuses=new Map(state.campuses.map(c=>[c.id,c.name]));
  const site=campuses.has(campus)?campus:'';
  const byClass=new Map<string,Allocation[]>();
  for(const row of data.allocations) {
    const list=byClass.get(row.classId)??[];
    list.push(row);byClass.set(row.classId,list);
  }
  const groups=(state.classes??[]).filter(group=>!site||group.campusId===site).map(group=>{
    const rows=byClass.get(group.id)??[];
    const active=rows.filter(row=>coversDay(row,data.today));
    const eligible=new Set(eligibleTeachers(state,group).map(t=>t.id));
    const working=active.filter(row=>eligible.has(row.teacherId));
    const lead=working.find(row=>!row.subject);
    const subjects=new Set(working.filter(row=>row.subject).map(row=>row.subject));
    const missing=(state.academic.subjectProfiles??[]).filter(p=>!subjects.has(p.name)&&
      p.offerings.some(o=>o.grade===group.grade&&o.rule==='compulsory')).map(p=>p.name);
    const gap=!lead||!subjects.size||missing.length>0;
    return {group,rows,lead,subjects,missing,gap,eligible,active,planned:rows.length-active.length};
  });
  const needs=groups.filter(item=>item.gap).length;
  const visible=groups.filter(({group,rows,gap})=>(!gaps||gap)&&
    [schoolClassName(group),...rows.flatMap(row=>[names.get(row.teacherId),row.subject])]
    .some(s=>s?.toLowerCase().includes(query.trim().toLowerCase())));
  const selected=chosen??visible.find(item=>item.gap)?.group.id??visible[0]?.group.id;
  if(!state.classes?.length)return <div className="ta-card"><AppEmpty icon={UsersRound} title="No classes yet">
    Create a class and choose its campus in Classes &amp; rosters first.
  </AppEmpty></div>;
  return <section className="ta-card">
    <div className="ta-heading">
      <div><h2>Class coverage</h2><p><RecordDate day={data.today}/> · {groups.length} {groups.length===1?'class':'classes'}</p></div>
      <div className="ta-controls">
        <label className="ta-search"><Search aria-hidden="true" size={16}/>
          <input type="search" aria-label="Find a class, subject or teacher" placeholder="Class, subject or teacher" value={query}
            onChange={e=>{setQuery(e.target.value);setChosen(null);}}/>
        </label>
        <select aria-label="Campus" value={site} onChange={e=>{setCampus(e.target.value);setChosen(null);}}>
          <option value="">All campuses</option>
          {state.campuses.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </div>
    </div>
    <div className="ta-notice" data-gap={!!needs}>
      {needs?<AlertCircle size={18}/>:<CheckCircle2 size={18}/>}
      <span>{needs?(needs===1?'1 class needs a teacher':needs+' classes need teachers'):
        groups.length?'All classes have a class teacher and subject coverage.':'No classes on this campus.'}</span>
      <button type="button" aria-pressed={gaps} className="text-button" disabled={!gaps&&!needs}
        onClick={()=>{setGaps(!gaps);setChosen(null);}}>{gaps?'Show all classes':'Show gaps only'}</button>
    </div>
    {!visible.length&&<p className="ta-blank">No matching classes. Try another campus or clear the filters.</p>}
    {visible.map(({group,rows,lead,missing,gap,subjects,eligible,planned,active})=>{
      const expanded=selected===group.id;
      const name=schoolClassName(group);
      const assigned=active.some(a=>!a.subject);
      const offered=subjectsForGrade(state.academic,group.grade);
      const priority=missing[0]||offered.find(name=>!subjects.has(name))||offered[0];
      const problem=!group.campusId?'Choose a campus for this class in Classes & rosters.':
        !eligible.size?'Assign active teachers to this campus in School locations first.':'';
      return <article key={group.id} className="ta-class" data-open={expanded}>
        <h3><button type="button" aria-expanded={expanded} className="ta-group"
          onClick={()=>setChosen(expanded?'':group.id)}>
          <span><strong>{name}</strong><small>{campuses.get(group.campusId??'')||'No campus'}</small></span>
          <span className="ta-lead" data-missing={!lead}>
            {lead?<strong>{names.get(lead.teacherId)}</strong>:<strong>{assigned?'No active class teacher':'No class teacher'}</strong>}
            <small>{lead?'Class teacher':'Needs assignment'}</small>
          </span>
          <span><strong>{subjects.size} {subjects.size===1?'subject':'subjects'}</strong>
            <small>{planned?planned+' scheduled':missing.length?missing.length+' compulsory missing':'Assigned today'}</small></span>
          <span className="ta-tag" data-gap={gap}>{gap?'Staffing gap':'Covered'}</span>
          <ChevronDown size={17} aria-hidden="true"/>
        </button></h3>
        {expanded&&<div className="ta-detail">
          {problem?<p className="ta-warning">{problem}</p>:<div className="ta-match">
            {!assigned&&<button type="button" className="button primary" disabled={disabled}
              onClick={e=>open(e.currentTarget,group,'')}><Plus size={15}/>Assign class teacher</button>}
            {priority?<button type="button" className={'button'+(assigned?' primary':'')} disabled={disabled}
              onClick={e=>open(e.currentTarget,group,priority)}>
              <Plus size={15}/>Add subject teacher
            </button>:<p>Set up subjects for this grade in Academic year.</p>}
          </div>}
          {missing.length>0&&<p className="ta-warning">Compulsory {missing.length===1?'subject needs':'subjects need'} a teacher · {missing.join(', ')}</p>}
          {!subjects.size&&!missing.length&&<p className="ta-warning">No active subject teachers.</p>}
          {rows.slice().sort((a,b)=>Number(coversDay(b,data.today))-Number(coversDay(a,data.today))||
            a.subject.localeCompare(b.subject)||(a.startsOn??'').localeCompare(b.startsOn??'')).map(row=>{
            const future=!coversDay(row,data.today);
            return <div key={row.id} className="ta-line ta-assignment">
              <div><strong>{row.subject||'Class teacher'}</strong>
                <p>{names.get(row.teacherId)||'Former teacher'}{!eligible.has(row.teacherId)&&' · Check access'}</p>
              </div>
              <div>
                <strong>{row.periods} {row.periods===1?'period':'periods'} per week</strong>
                <p>{future&&<span className="ta-tag">Scheduled</span>} <AssignmentDates row={row}/></p>
              </div>
              <div className="ta-actions">
                <button type="button" className="button" disabled={disabled||!!problem}
                  onClick={e=>open(e.currentTarget,group,row.subject,row)}>Change</button>
                <button type="button" className="text-button" disabled={disabled} onClick={e=>open(e.currentTarget,group,row.subject,row,true)}>
                  {future?'Cancel':'End'}
                </button>
              </div>
            </div>;
          })}
        </div>}
      </article>;
    })}
    <p className="ta-note"><CalendarDays size={15}/> Gaps flag a missing class teacher, no subject teachers or uncovered compulsory subjects. Scheduled assignments start on their first day.</p>
  </section>;
}

type Props={state:State;workspaceId:string;revision?:number;onRefresh:()=>void};
export function TeacherAllocations(props:Props) {
  return <AllocationPanel key={props.workspaceId} {...props}/>;
}

function AllocationPanel({state,workspaceId,revision,onRefresh}:Props) {
  const [view,setView]=useState<typeof views[number]>('Classes');
  const [pages,setPages]=useState<number[]>([]);
  const [edit,setEdit]=useState<EditAllocation>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const trigger=useRef<HTMLButtonElement>(null);
  const cursor=pages.at(-1);
  const url=allocationEndpoint+'?'+new URLSearchParams({workspaceId})+(cursor?'&before='+cursor:'');
  const resource=useAcademicResource<AllocationData>(url,true);
  const request=useAcademicRequest();
  const data=resource.data;
  const {reload}=resource;
  useEffect(()=>{
    if(revision===undefined||!data)return;
    if(data.revision>revision)onRefresh();
    if(data.revision<revision)reload();
  },[data?.revision,revision,onRefresh,reload]);
  function refresh(){setError('');onRefresh();reload();}
  async function write(change:AllocationWrite) {
    if(!edit||busy)return;
    setBusy(true);setError('');
    try {
      await request<AllocationData>(allocationEndpoint,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({workspaceId,revision:edit.revision,...change})});
      setMessage(change.action==='save'?(change.values.startsOn>edit.today?'Assignment scheduled.':'Teacher assignment saved.'):
        edit.previous?.startsOn&&edit.previous.startsOn>edit.today?'Scheduled assignment cancelled.':
        change.values.effectiveOn>edit.today?'End date saved.':'Assignment ended.');
      setEdit(undefined);refresh();
    } catch(e) {setError(e instanceof Error?e.message:'Could not save the assignment. Refresh and try again.');}
    finally {setBusy(false);}
  }
  if(resource.error)return <AppError message={resource.error} onRetry={refresh}/>;
  if(!data)return <AppLoading label="Loading teacher allocations…"/>;
  const disabled=busy||resource.loading||(revision!==undefined&&revision!==data.revision);
  const open:Scope['open']=(target,group,subject,previous,end)=>{
    trigger.current=target;setError('');setMessage('');
    setEdit({group,subject,previous,end,revision:data.revision,today:data.today});
  };
  return <section className="ta-panel" id="teacher-allocations" aria-label="Teacher allocations" data-ph-no-capture data-ph-no-record>
    <div className="ta-toolbar">
      <div className="ta-tabs" role="group" aria-label="Allocation views">
        {views.map(tab=><button type="button" key={tab} aria-pressed={view===tab} onClick={()=>{setView(tab);setPages([]);}}>{tab}</button>)}
      </div>
      <button type="button" className="button" disabled={busy||resource.loading} onClick={refresh}>
        <RefreshCw size={15}/>{resource.loading?'Refreshing…':'Refresh'}</button>
    </div>
    {view==='Classes'?<ClassCoverage state={state} data={data} disabled={disabled} open={open}/>:
      view==='Workload'?<TeacherWorkload state={state} data={data}/>:
      <AllocationHistory state={state} data={data} pages={pages} setPages={setPages} disabled={disabled}/>}
    {edit&&<AllocationEditor edit={edit} state={state} data={data} trigger={trigger} busy={busy} error={error}
      onClose={()=>{if(!busy)setEdit(undefined);}} onSave={write}/>}
    <AppToast message={message}/>
  </section>;
}
