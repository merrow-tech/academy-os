'use client';

import {useId,useState,type FormEvent} from 'react';
import {admissionDocumentKeys,admissionDocumentLabels,type AdmissionDocument} from '@/features/admissions/lib/admissions';
import {
  documentByteLimit,documentExpiry,studentDocumentPath,type StudentDocument,type StudentDocumentsResult,
} from '@/features/people/lib/student-documents';
import {academicRequest,useAcademicResource} from '@/shared/hooks/use-academic-resource';
import {Badge,Field} from '@/shared/ui/primitives';
import {RecordDate,RecordFacts} from '@/shared/ui/record-facts';
import {SchoolTimestamp} from '@/shared/ui/school-timestamp';
import {AppLoading} from '@/shared/ui/workspace-data';

type StudentRef={workspaceId:string;studentId:string};
type Panel='upload'|'reject'|'expiry'|'history';
const messages={upload:'File uploaded for verification.',verify:'Version verified.',reject:'Version rejected.',expiry:'Expiry updated.'};
const statusLabels={pending:'Needs verification',verified:'Verified',rejected:'Rejected'};


export function StudentDocuments(student:StudentRef) {
  const heading=useId();
  const content=useId();
  const [open,setOpen]=useState(false);
  return <section className="student-identity" aria-labelledby={heading} data-ph-no-capture data-ph-no-record>
    <div className="student-identity-heading">
      <h3 id={heading}>Student documents</h3>
      <button type="button" className="button" aria-controls={content} aria-expanded={open} onClick={()=>setOpen(!open)}>
        {open?'Hide documents':'View documents'}
      </button>
    </div>
    <div id={content} hidden={!open}>{open && <DocumentList key={student.studentId} student={student}/>}</div>
  </section>;
}

function DocumentList({student}:{student:StudentRef}) {
  const list=useAcademicResource<StudentDocumentsResult>(studentDocumentPath+'?'+new URLSearchParams(student));
  const [selected,select]=useState<AdmissionDocument>();
  const [message,notify]=useState('');
  const records=list.data?.records;
  return <>
    {message && <p role="status">{message}</p>}
    {list.loading && <AppLoading label="Loading documents…"/>}
    {list.error && <p role="alert">{list.error} <button className="text-button" type="button" onClick={list.reload}>Retry</button></p>}
    {records && list.data && <ul className="student-register-list student-documents">
      {admissionDocumentKeys.map(kind=>{
        const current=records.find(d=>d.kind===kind);
        const expiry=documentExpiry(current?.expiresOn??null,list.data!.today);
        const expanded=selected===kind;
        return <li key={kind}>
          <button type="button" className="student-document-toggle" aria-expanded={expanded}
            onClick={()=>{select(expanded?undefined:kind);notify('')}}>
            <span>{admissionDocumentLabels[kind]}{current && <small className="student-register-meta">
              Version {current.version} · {current.expiresOn?<>Expiry date <RecordDate day={current.expiresOn}/></>:'No expiry set'}
            </small>}</span>
            <span className="student-document-state">
              {expiry && <Badge tone={expiry==='Expired'?'rose':'sand'}>{expiry}</Badge>}
              <Badge tone={current?.status==='verified'?'sage':current?.status==='rejected'?'rose':'neutral'}>
                {current?statusLabels[current.status]:'Not uploaded'}
              </Badge>
              <span aria-hidden="true">{expanded?'−':'+'}</span>
            </span>
          </button>
          {expanded && <DocumentEditor key={current?.revision??'new'} student={student} kind={kind} current={current}
            reload={list.reload} saved={message=>{notify(message);list.reload()}}/>}
        </li>;
      })}
    </ul>}
  </>;
}

function Version({doc,busy,download}:{doc:StudentDocument;busy:boolean;download:(doc:StudentDocument)=>void}) {
  return <div className="student-document-version">
    <strong>{doc.filename}</strong> ({Math.ceil(doc.size/1024)} KB)
    <RecordFacts items={[
      ['Version',doc.version],
      ['Uploaded by',doc.uploadedBy],
      ['Uploaded',<SchoolTimestamp at={doc.uploadedAt}/>],
      ['Expiry date',doc.expiresOn?<RecordDate day={doc.expiresOn}/>:'No expiry set'],
      ['Verification',statusLabels[doc.status]],
      ['Reviewed by',doc.reviewedBy],
      ['Reviewed',doc.reviewedAt&&<SchoolTimestamp at={doc.reviewedAt}/>],
      ['Reason for rejection',doc.reason],
    ]}/>
    <button type="button" className="text-button" disabled={busy} onClick={()=>download(doc)}>Download version {doc.version}</button>
  </div>;
}

function DocumentEditor({student,kind,current,saved,reload}:{
  student:StudentRef;kind:AdmissionDocument;current?:StudentDocument;saved:(message:string)=>void;reload:()=>void;
}) {
  const [panel,setPanel]=useState<Panel|undefined>(current?undefined:'upload');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const history=useAcademicResource<StudentDocumentsResult>(panel==='history'
    ?studentDocumentPath+'?'+new URLSearchParams({...student,kind}):undefined);
  const params={...student,kind};

  async function run(action:keyof typeof messages|'download',form?:FormData,doc=current) {
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      if (action==='download' && doc) {
        const response=await fetch(studentDocumentPath,{method:'POST',cache:'no-store',
          headers:{'Content-Type':'application/json'},body:JSON.stringify({...params,action,id:doc.id})});
        if (!response.ok) throw new Error((await response.json()).error || 'Download failed.');
        const url=URL.createObjectURL(await response.blob());
        const link=document.createElement('a');
        link.href=url;
        link.download=response.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/)?.[1]??kind+'-v'+doc.version;
        link.click();
        setTimeout(()=>URL.revokeObjectURL(url),30000);
        return;
      }
      if (action==='download') return;
      if (action==='upload' && form) {
        const file=form.get('file');
        if (!(file instanceof File) || !file.size || file.size>documentByteLimit) throw new Error('Choose a non-empty file up to 3 MB.');
        for (const [key,value] of Object.entries({...params,action})) form.set(key,value);
        if (current) form.set('expected',current.revision);
        if (!form.get('expiresOn')) form.delete('expiresOn');
        await academicRequest(studentDocumentPath,{method:'POST',body:form});
      } else {
        await academicRequest(studentDocumentPath,{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({...params,action,id:current?.id,expected:current?.revision,
            expiresOn:form?.get('expiresOn')||null,reason:form?.get('reason')})});
      }
      saved(messages[action]);
    } catch (cause) {
      setError(cause instanceof Error?cause.message:'Please try again.');
    } finally {setBusy(false)}
  }

  function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (panel && panel!=='history') void run(panel,new FormData(event.currentTarget));
  }
  function version(doc:StudentDocument) {
    return <Version key={doc.id} doc={doc} busy={busy} download={item=>void run('download',undefined,item)}/>;
  }
  function choose(next?:Panel) {setError('');setPanel(next)}
  return <div className="student-document-editor" aria-busy={busy}>
    {current && version(current)}
    {current && !panel && <div className="student-register-controls">
      {current.status==='pending' && <>
        <button type="button" className="button primary" disabled={busy} onClick={()=>void run('verify')}>Verify version {current.version}</button>
        <button type="button" className="button" disabled={busy} onClick={()=>choose('reject')}>Reject</button>
      </>}
      <button type="button" className="button" disabled={busy} onClick={()=>choose('upload')}>Replace file</button>
      <button type="button" className="button" disabled={busy} onClick={()=>choose('expiry')}>Edit expiry</button>
      {current.version>1 && <button type="button" className="button" onClick={()=>choose('history')}>Version history</button>}
    </div>}
    {panel==='history' && <>
      <strong>Previous versions</strong>
      {history.loading && <AppLoading label="Loading history…"/>}
      {history.error && <p role="alert">{history.error} <button type="button" className="text-button" onClick={history.reload}>Retry</button></p>}
      {history.data && (history.data.records[0]?.revision===current?.revision
        ?history.data.records.slice(1).map(version)
        :<button type="button" className="text-button" onClick={reload}>Document changed. Reload documents</button>)}
      <button type="button" className="button" onClick={()=>choose()}>Close history</button>
    </>}
    {panel && panel!=='history' && <form key={panel} onSubmit={submit}>
      {panel==='upload' && <>
        {current && <small>Previous versions stay on file. The replacement needs verification.</small>}
        <Field label="Choose file" hint="PDF, JPEG or PNG · Up to 3 MB">
          <input name="file" type="file" accept="application/pdf,image/jpeg,image/png" required disabled={busy}/>
        </Field>
      </>}
      {panel==='reject'?<Field label="Reason for rejection">
        <input name="reason" maxLength={300} required disabled={busy}/>
      </Field>:<Field label="Expiry date (optional)" hint={panel==='expiry'?'Clear the date to remove the expiry.':undefined}>
        <input name="expiresOn" type="date" defaultValue={panel==='expiry'?current?.expiresOn??'':''} disabled={busy}/>
      </Field>}
      <div className="student-register-controls">
        <button className="button primary" type="submit" disabled={busy}>
          {panel==='reject'?'Confirm rejection':panel==='expiry'?'Save expiry':current?'Upload replacement':'Upload file'}
        </button>
        {current && <button type="button" className="button" disabled={busy} onClick={()=>choose()}>Cancel</button>}
      </div>
    </form>}
    {busy && <span role="status">Working…</span>}
    {error && <p role="alert">{error} <button type="button" className="text-button" onClick={reload}>Reload documents</button></p>}
  </div>;
}
