'use client';

import {useState,type RefObject} from 'react';
import {useAcademicResource} from '@/shared/hooks/use-academic-resource';
import {Modal} from '@/shared/ui/primitives';
import {RecordTime} from '@/shared/ui/record-facts';
import {validSchoolTimezone} from '@/shared/lib/school-timezones';
import {groupEndpoint,type AcademicGroup,type GroupAccess,type GroupEvent,type GroupHistory,type GroupSnapshot} from '../lib/academic-groups';

const verbs={create:'created',update:'updated',archive:'archived',sync:'updated'};

function Changes({before,after,added,removed}:GroupEvent) {
  const rows=[
    ['Teachers added',added.teachers],
    ['Teachers removed',removed.teachers],
    ['Students added',added.students],
    ['Students removed',removed.students],
  ] as const;
  return <>
    {before&&before.name!==after.name&&<p>Previously named {before.name}</p>}
    {before&&before.subject!==after.subject&&<p>Subject changed from {before.subject} to {after.subject}</p>}
    {before&&before.archived!==after.archived&&<p>{after.archived?'Archived':'Restored'}</p>}
    {before?.capacity!==after.capacity&&after.capacity!==null&&<p>Student limit {before?.capacity?'changed from '+before.capacity+' to ':'set to '}{after.capacity}</p>}
    {rows.map(([label,names])=>names.length>0&&<p key={label}><strong>{label} · </strong>{names.slice(0,3).join(', ')}
      {names.length>3&&' and '+(names.length-3)+' more'}</p>)}
    <details>
      <summary>View roster details</summary>
      {before&&<Snapshot label="Before" value={before}/>}
      <Snapshot label="After" value={after}/>
    </details>
  </>;
}
function Snapshot({value,label}:{value:GroupSnapshot;label:string}) {
  return <div className="agp-snapshot">
    <strong>{label} · {value.name}</strong>
    <p>Teachers ({value.teachers.length}) · {value.teachers.join(', ')||'None'}</p>
    <p>Students ({value.students.length}) · {value.students.join(', ')||'None'}</p>
  </div>;
}

export function GroupHistoryDialog({workspaceId,access,campusId,group,timezone,returnFocus,onClose}:{
  workspaceId:string;access:GroupAccess;campusId:string;group:AcademicGroup;timezone:string;
  returnFocus:RefObject<HTMLButtonElement|null>;onClose:()=>void;
}) {
  const [pages,setPages]=useState<number[]>([]);
  const params=new URLSearchParams({workspaceId,access,campusId,id:group.id});
  if (pages.length) params.set('before',String(pages.at(-1)));
  const {data,loading,error,reload}=useAcademicResource<GroupHistory>(groupEndpoint+'?'+params);
  const zone=validSchoolTimezone(timezone)?timezone:'UTC';
  return <Modal title="Assignment history" eyebrow={group.name} returnFocus={returnFocus} onClose={onClose} className="agp-dialog">
    <div className="modal-body agp-history" data-ph-no-capture data-ph-no-record>
      {loading&&<p role="status">Loading history…</p>}
      {error&&<p role="alert">{error} <button type="button" className="text-button" onClick={reload}>Retry</button></p>}
      {data&&<>
        {!data.events.length?<p>No changes recorded yet.</p>:<ol>
          {data.events.map(entry=><li key={entry.id}>
            <h3>{entry.actor} {verbs[entry.action]} {entry.after.name}</h3>
            <RecordTime at={entry.recordedAt} timezone={zone}/>
            {entry.action==='sync'&&<p>Updated automatically after a change to school records.</p>}
            <Changes {...entry}/>
          </li>)}
        </ol>}
        {(pages.length>0||data.next!==null)&&<div className="agp-actions">
          <button type="button" className="button" disabled={!pages.length} onClick={()=>setPages(pages.slice(0,-1))}>Newer changes</button>
          <button type="button" className="button" disabled={data.next===null} onClick={()=>{if(data.next!==null)setPages([...pages,data.next]);}}>Older changes</button>
        </div>}
      </>}
    </div>
  </Modal>;
}
