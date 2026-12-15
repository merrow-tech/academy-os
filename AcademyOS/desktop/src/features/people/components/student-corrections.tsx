'use client';

import {useRef,useState,type RefObject} from 'react';
import {ChevronLeft,FilePenLine,GitMerge,Plus} from 'lucide-react';
import {useAcademicRequest,useAcademicResource,useSampleAcademicData} from '@/shared/hooks/use-academic-resource';
import {schoolDate} from '@/shared/lib/dates';
import {useHydrated} from '@/shared/ui/mac-entry';
import {Badge,Field,Modal} from '@/shared/ui/primitives';
import {RecordDate,RecordTime} from '@/shared/ui/record-facts';
import {AppEmpty,AppError,AppLoading,InsetList,InsetRow} from '@/shared/ui/workspace-data';
import {studentRegisterPath,studentRegisterSearchLimit,type StudentRegisterSearch} from '../lib/student-register';
import {correctionsPath,type CorrectionAction,type CorrectionRequest,type Corrections,type StudentIdentity} from '../lib/student-corrections';
import './student-corrections.css';

type Props={workspaceId:string;studentId?:string;disabled?:boolean;onApplied?:(archivedId?:string)=>void};
type Page={view:'pending'|'history'|'find'} | {view:'new';id:string} | {view:'review';id:string};
type Save=(action:CorrectionAction,revision:number)=>void;
const labels={correct:'Identity correction',merge:'Duplicate merge'};
const states={pending:'Pending',approved:'Approved',declined:'Declined'};
const noteText=(value:string)=>value.trim().replace(/[\r\n\t]+/g,' ');

function correctionUrl(workspaceId:string,studentId?:string) {
  return correctionsPath+'?'+new URLSearchParams({workspaceId,...(studentId?{studentId}:{})});
}

export function StudentCorrections(props:Props) {
  const hydrated=useHydrated();
  const [open,setOpen]=useState(false);
  const trigger=useRef<HTMLButtonElement>(null);
  return <>
    <button className="button corrections-open" ref={trigger} type="button" disabled={props.disabled||!hydrated}
      aria-haspopup="dialog" onClick={()=>setOpen(true)}>
      <FilePenLine size={17} aria-hidden="true"/>{props.studentId?'Correct details or merge':'Corrections & merges'}
    </button>
    {open&&<CorrectionDialog {...props} trigger={trigger} close={()=>setOpen(false)}/>}
  </>;
}

function CorrectionDialog({workspaceId,studentId,onApplied,trigger,close}:Props & {
  trigger:RefObject<HTMLButtonElement|null>;close:()=>void;
}) {
  const request=useAcademicRequest();
  const sample=useSampleAcademicData();
  const [page,setPage]=useState<Page>(studentId?{view:'new',id:studentId}:{view:'pending'});
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const result=useAcademicResource<Corrections>(correctionUrl(workspaceId,page.view==='new'?page.id:studentId));
  const data=result.data;
  const pending=data?.requests.filter(r=>r.status==='pending')??[];
  const history=data?.requests.filter(r=>r.status!=='pending')??[];
  const review=page.view==='review'?data?.requests.find(r=>r.id===page.id):undefined;
  const rows=page.view==='history'?history:pending;

  function go(next:Page) {
    setError('');setMessage('');setPage(next);
  }
  async function save(action:CorrectionAction,revision:number) {
    if(!data||busy)return;
    setBusy(true);setError('');
    try {
      await request(correctionsPath,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({workspaceId,revision,...action})});
      const decided='requestId' in action;
      go({view:decided?'history':'pending'});
      setMessage(action.action==='approve'?'Approved. The register has been updated.':
        action.action==='decline'?'Declined. The register is unchanged.':'Request sent for review. The register is unchanged.');
      if(action.action==='approve')onApplied?.(review?.duplicate?.id);
      result.reload();
    } catch(caught) {
      setError(caught instanceof Error?caught.message:'Could not save this request.');
    } finally {setBusy(false)}
  }

  return <Modal title="Corrections & merges" eyebrow="Student Master Register" returnFocus={trigger}
    className="corrections-dialog" closeOnBackdrop={false} onClose={()=>{if(!busy)close()}}>
    <div className="corrections cr-stack" data-ph-no-capture data-ph-no-record aria-busy={busy||result.loading}>
      {sample&&<p className="cr-note">Sample school. Changes stay in this preview.</p>}
      {message&&<p className="cr-success" role="status">{message}</p>}
      {page.view!=='pending'&&page.view!=='history'&&<button type="button" className="text-button cr-back" disabled={busy}
        onClick={()=>go({view:review&&review.status!=='pending'?'history':'pending'})}>
        <ChevronLeft size={16} aria-hidden="true"/>Back to requests
      </button>}
      {result.loading&&<AppLoading label="Loading student requests…"/>}
      {result.error&&<AppError title="Could not load requests" message={result.error} onRetry={result.reload}/>}
      {data&&(page.view==='pending'||page.view==='history')&&<>
        {data.student&&<StudentHeading student={data.student}/>}
        <div className="cr-bar">
          <div role="group" aria-label="Requests" className="cr-tabs">
            <button type="button" aria-pressed={page.view==='pending'} onClick={()=>go({view:'pending'})}>Pending ({pending.length})</button>
            <button type="button" aria-pressed={page.view==='history'} onClick={()=>go({view:'history'})}>History</button>
          </div>
          {(!studentId||!pending.length)&&<button type="button" className="button primary"
            onClick={()=>go(studentId?{view:'new',id:studentId}:{view:'find'})}>
            <Plus size={16} aria-hidden="true"/>New request
          </button>}
        </div>
        {rows.length?<InsetList label={page.view==='history'?'Reviewed requests':'Pending requests'}>
          {rows.map(r=><InsetRow key={r.id} onClick={()=>go({view:'review',id:r.id})}
            icon={r.duplicate?<GitMerge size={18}/>:<FilePenLine size={18}/>}
            title={r.before.name+' · '+r.before.admissionNo}
            detail={<>{labels[r.kind]} · {r.before.campus}<br/>{r.reviewedBy||r.requestedBy} · <RecordTime at={r.reviewedAt||r.requestedAt} timezone={data.timezone||'UTC'}/></>}
            value={r.status==='pending'?(r.canReview?'Review':'Your request'):<RequestStatus status={r.status}/>}/>)}
        </InsetList>:page.view==='history'?
          <AppEmpty compact title="No decisions yet">Approved and declined requests will appear here.</AppEmpty>:
          <AppEmpty compact title="No pending requests">Start a new request to correct a student’s details or merge two records.</AppEmpty>}
      </>}
      {data&&page.view==='find'&&<>
        <div><h3>Choose a student</h3><p>For a merge, choose the record to keep. Keep the one linked to Admissions and the family.</p></div>
        <StudentLookup workspaceId={workspaceId} select={id=>go({view:'new',id})}/>
      </>}
      {data&&page.view==='new'&&(pending.length?
        <AppEmpty compact title="A request is already pending" action={<button type="button" className="button"
          onClick={()=>go({view:'review',id:pending[0].id})}>View pending request</button>}>Wait for a decision before requesting another change for {data.student?.name||'this student'}.</AppEmpty>
        :data.student?<Proposal key={page.id} workspaceId={workspaceId} student={data.student} revision={data.revision}
          timezone={data.timezone} busy={busy} save={save}/>:<AppError title="This student is unavailable" onRetry={result.reload}/>)}
      {data&&page.view==='review'&&(review?<Review key={review.id} item={review} timezone={data.timezone}
        revision={data.revision} busy={busy} save={save}/>:<AppEmpty compact title="This request is no longer available">Return to the list to check its status.</AppEmpty>)}
      {busy&&<AppLoading label="Saving request…"/>}
      {error&&<div className="cr-note" role="alert">{error}{' '}
        <button type="button" className="text-button" onClick={()=>{setError('');result.reload()}}>Reload records</button>
      </div>}
    </div>
  </Modal>;
}

function RequestStatus({status}:{status:CorrectionRequest['status']}) {
  return <Badge tone={status==='approved'?'sage':status==='declined'?'rose':'neutral'}>{states[status]}</Badge>;
}

function StudentHeading({student}:{student:StudentIdentity}) {
  return <div><h3>{student.name}</h3><p>{student.admissionNo} · {student.className||student.grade} · {student.campus}</p></div>;
}

function StudentLookup({workspaceId,keeper,select}:{workspaceId:string;keeper?:StudentIdentity;select:(id:string)=>void}) {
  const [term,setTerm]=useState('');
  const [page,setPage]=useState(0);
  const results=useAcademicResource<StudentRegisterSearch>(studentRegisterPath+'?'+new URLSearchParams({
    workspaceId,q:term,page:String(page),...(keeper?{campus:keeper.campusId,excludeStudent:keeper.id}:{}),
  }));
  const students=results.data?.students.filter(s=>!keeper||(s.id!==keeper.id&&s.grade===keeper.grade&&s.campusId===keeper.campusId));
  const label=keeper?'Find the duplicate':'Search enrolled students';
  return <div className="cr-stack">
    <form className="cr-search" role="search" aria-label={label} onSubmit={e=>{
      e.preventDefault();
      const query=String(new FormData(e.currentTarget).get('q')??'').trim();
      if(query===term&&!page)results.reload();
      setTerm(query);setPage(0);
    }}>
      <Field label={label}><input type="search" autoFocus name="q" placeholder="Name, admission or SR number" maxLength={studentRegisterSearchLimit}/></Field>
      <button type="submit" className="button">Search</button>
    </form>
    {results.loading&&<AppLoading label="Searching students…"/>}
    {results.error&&<AppError title="Search unavailable" message={results.error} onRetry={results.reload}/>}
    {students&&(students.length?<InsetList label="Student matches">
      {students.map(s=><InsetRow key={s.id} title={s.name+' · '+s.admissionNo}
        detail={[s.className||s.grade,s.campus,s.srNumber&&'SR '+s.srNumber].filter(Boolean).join(' · ')}
        value={keeper?'Compare':'Select'} onClick={()=>select(s.id)}/>)}
    </InsetList>:<p role="status">No matching students on this page.{results.data?.hasMore?' Try the next page.':''}</p>)}
    {(page>0||results.data?.hasMore)&&<nav className="cr-bar" aria-label="Student search pages">
      <button className="button" type="button" disabled={!page||results.loading} onClick={()=>setPage(page-1)}>Previous</button>
      Page {page+1}
      <button className="button" type="button" disabled={!results.data?.hasMore||results.loading} onClick={()=>setPage(page+1)}>Next</button>
    </nav>}
  </div>;
}

const fields={name:'Name',admissionNo:'Admission number',birthDate:'Date of birth',srNumber:'SR number',className:'Class'};
type FieldName=keyof typeof fields;

function Comparison({left,right,merge=false,approved=false}:{
  left:StudentIdentity;right:StudentIdentity;merge?:boolean;approved?:boolean;
}) {
  const keys=(Object.keys(fields) as FieldName[]).filter(key=>merge||left[key]!==right[key]);
  function value(student:StudentIdentity,key:FieldName) {
    if(key==='className')return student.className||student.grade;
    if(key==='birthDate'&&student.birthDate)return <RecordDate day={student.birthDate}/>;
    return student[key]||'Not set';
  }
  if(!keys.length)return null;
  return <table className="cr-comparison" aria-label={merge?'Records to merge':'Changes to the student record'}>
    <thead><tr><th scope="col">Field</th><th scope="col">{merge?(approved?'Kept':'Keep'):'Before'}</th>
      <th scope="col">{merge?(approved?'Archived':'Duplicate'):approved?'After':'Proposed'}</th></tr></thead>
    <tbody>{keys.map(key=><tr key={key}><th scope="row">{fields[key]}</th>
      <td className={merge?'cr-result':''}>{value(left,key)}</td>
      <td className={merge?'':'cr-result'}>{value(right,key)}</td>
    </tr>)}</tbody>
  </table>;
}

function Proposal({workspaceId,student,revision,timezone,busy,save}:{
  workspaceId:string;student:StudentIdentity;revision:number;timezone:string;busy:boolean;save:Save;
}) {
  // Keep the version the requester actually saw, even if the register refreshes while they type.
  const [original]=useState({student,revision});
  const before=original.student;
  const [merge,setMerge]=useState(false);
  const [candidate,setCandidate]=useState<string>();
  const [name,setName]=useState(before.name);
  const [admission,setAdmission]=useState(before.admissionNo);
  const [birthDate,setBirthDate]=useState(before.birthDate??'');
  const [reason,setReason]=useState('');
  const details=useAcademicResource<Corrections>(merge&&candidate?correctionUrl(workspaceId,candidate):undefined);
  const duplicate=details.data?.student;
  const conflict=details.data?.requests.some(r=>r.status==='pending')?'This duplicate already has a pending request.':
    duplicate&&before.birthDate&&duplicate.birthDate&&before.birthDate!==duplicate.birthDate?'The birth dates differ. Verify and correct them before merging.':
    duplicate?.srNumber&&before.srNumber?'Both records have an SR number. Resolve the conflict before merging.':
    duplicate?.className&&!before.className?'Keep the record assigned to a class. Start the request from that record.':'';
  const after={...before,name:name.trim(),admissionNo:admission.trim(),birthDate:birthDate||null};
  const changed=after.name!==before.name||after.admissionNo!==before.admissionNo||after.birthDate!==before.birthDate;
  const ready=merge?duplicate&&!conflict:changed&&after.name.length>=2&&after.admissionNo;
  function changeType(next:boolean) {
    if(next===merge)return;
    setMerge(next);setReason('');setCandidate(undefined);
  }
  return <div className="cr-stack">
    <StudentHeading student={before}/>
    <div className="cr-tabs" role="group" aria-label="Request type">
      <button type="button" aria-pressed={!merge} disabled={busy} onClick={()=>changeType(false)}>Correct details</button>
      <button type="button" aria-pressed={merge} disabled={busy} onClick={()=>changeType(true)}>Merge duplicate</button>
    </div>
    {merge&&<>
      <p>Keep the record linked to Admissions and the family. Both records must have the same campus, grade and RTE status. Resolve conflicting links before merging.</p>
      {!candidate?<StudentLookup workspaceId={workspaceId} keeper={before} select={setCandidate}/>:<>
        {details.loading&&<AppLoading label="Checking duplicate…"/>}
        {(details.error||(details.data&&!duplicate))&&<AppError title="Could not check the duplicate" message={details.error} onRetry={details.reload}/>}
        {duplicate&&<Comparison left={before} right={duplicate} merge/>}
        {conflict&&<p className="cr-note" role="alert">{conflict}</p>}
        {duplicate&&!conflict&&<Comparison left={before} right={{...before,
          birthDate:before.birthDate??duplicate.birthDate,srNumber:before.srNumber??duplicate.srNumber}}/>}
        <button className="text-button cr-back" type="button" disabled={busy} onClick={()=>setCandidate(undefined)}>Choose another duplicate</button>
      </>}
    </>}
    {(!merge||(duplicate&&!conflict))&&<form className="cr-stack" onSubmit={event=>{
      event.preventDefault();
      if(!ready||!reason.trim()||busy)return;
      const base={studentId:before.id,reason:noteText(reason)};
      if(merge&&duplicate)save({...base,action:'merge',duplicateId:duplicate.id},original.revision);
      else save({...base,action:'correct',name:after.name,admissionNo:after.admissionNo,birthDate:after.birthDate},original.revision);
    }}>
      {!merge&&<>
        <div className="cr-fields">
          <Field label="Student name"><input required minLength={2} maxLength={120} value={name} disabled={busy} onChange={e=>setName(e.target.value)}/></Field>
          <Field label="Admission number"><input required maxLength={64} value={admission} disabled={busy} onChange={e=>setAdmission(e.target.value)}/></Field>
          <Field label="Date of birth"><input type="date" max={schoolDate(timezone)} value={birthDate} disabled={busy} onChange={e=>setBirthDate(e.target.value)}/></Field>
        </div>
        {changed&&after.name&&after.admissionNo&&<Comparison left={before} right={after}/>}
      </>}
      <Field label="Reason for request"><textarea required maxLength={500} rows={2} disabled={busy}
        placeholder="Explain the change and how you verified it." value={reason} onChange={e=>setReason(e.target.value)}/></Field>
      <p>{merge&&duplicate&&<>Approval will archive {duplicate.admissionNo} and keep {before.admissionNo}. </>}
        Another Admissions or Front Office staff member must review this request.</p>
      <div className="cr-actions"><button type="submit" className="button primary" disabled={busy||!ready||!reason.trim()}>Send for review</button></div>
    </form>}
  </div>;
}

function Review({item,timezone,revision,busy,save}:{
  item:CorrectionRequest;timezone:string;revision:number;busy:boolean;save:Save;
}) {
  const [decision,setDecision]=useState<'approve'|'decline'>();
  const [comment,setComment]=useState('');
  const {before,after,duplicate,status,linked}=item;
  const links=linked?[
    linked.documents && `${linked.documents} document version${linked.documents===1?'':'s'}`,
    linked.identifiers && `${linked.identifiers} identifier${linked.identifiers===1?'':'s'}`,
    linked.siblings && `${linked.siblings} sibling link${linked.siblings===1?'':'s'}`,
  ].filter(Boolean).join(', '):'';
  const approved=status==='approved';
  const pending=status==='pending';
  return <div className="cr-stack">
    <div className="cr-bar"><StudentHeading student={before}/><RequestStatus status={status}/></div>
    <div><strong>{labels[item.kind]}</strong><p className="cr-reason">{item.reason}</p>
      <small>Requested by {item.requestedBy} · <RecordTime at={item.requestedAt} timezone={timezone||'UTC'}/></small></div>
    {duplicate&&<Comparison left={before} right={duplicate} merge approved={approved}/>}
    <Comparison left={before} right={after} approved={approved}/>
    {duplicate&&<p className="cr-note">{approved?
      <>Kept {after.admissionNo} and archived {duplicate.admissionNo}.</>:pending?
      <>Approval will keep {after.admissionNo} and archive {duplicate.admissionNo}. Check that the record to keep has the correct Admissions and family links.</>:
      'Both records were left unchanged.'}</p>}
    {links&&(pending||approved)&&<p>{approved?'Included in the merge':'Included if approved'} · {links}</p>}
    {!pending?<div>
      <strong>{states[status]} by {item.reviewedBy}</strong>
      {item.reviewedAt&&<small> · <RecordTime at={item.reviewedAt} timezone={timezone||'UTC'}/></small>}
      {item.comment&&<p className="cr-reason">{item.comment}</p>}
    </div>:!item.canReview?<p className="cr-note">You can’t review your own request. Another Admissions or Front Office staff member must decide.</p>:
    !decision?<div className="cr-actions">
      <button type="button" className="button" onClick={()=>setDecision('decline')}>Decline</button>
      <button type="button" className="button primary" onClick={()=>setDecision('approve')}>{duplicate?'Approve merge':'Approve correction'}</button>
    </div>:<form className="cr-stack" onSubmit={e=>{
      e.preventDefault();
      if(!busy&&(decision==='approve'||comment.trim()))save({action:decision,requestId:item.id,comment:noteText(comment)},revision);
    }}>
      {decision==='approve'&&<strong>Apply this {duplicate?'merge':'correction'} to the register now?</strong>}
      <Field label={decision==='decline'?'Reason for declining':'Review note (optional)'}>
        <textarea autoFocus rows={2} required={decision==='decline'} maxLength={500} disabled={busy} value={comment} onChange={e=>setComment(e.target.value)}/>
      </Field>
      <div className="cr-actions">
        <button type="button" className="button" disabled={busy} onClick={()=>{setComment('');setDecision(undefined)}}>Cancel</button>
        <button type="submit" className={'button '+(decision==='approve'?'primary':'danger')} disabled={busy||(decision==='decline'&&!comment.trim())}>
          {decision==='approve'?'Confirm approval':'Confirm decline'}
        </button>
      </div>
    </form>}
  </div>;
}
