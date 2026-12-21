'use client';

import {useState,type FormEvent,type RefObject} from 'react';
import {Archive,Search} from 'lucide-react';
import {useAcademicRequest} from '@/shared/hooks/use-academic-resource';
import {Field,Modal} from '@/shared/ui/primitives';
import {
  assignmentConflict,groupChanged,groupConflict,groupEligibility,groupEndpoint,groupSubjects,parseGroupWrite,
  type AcademicGroup,type GroupAccess,type GroupData,type GroupKind,
} from '../lib/academic-groups';

type Props={
  workspaceId:string;access:GroupAccess;data:GroupData;kind:GroupKind;group?:AcademicGroup;
  returnFocus:RefObject<HTMLButtonElement|null>;onClose:()=>void;onSaved:(message:string)=>void;
};
const descriptors={composite:'group',elective:'elective',house:'house'};

export function GroupEditor({workspaceId,access,data,kind,group,returnFocus,onClose,onSaved}:Props) {
  const request=useAcademicRequest();
  const [draft,setDraft]=useState<AcademicGroup>(()=>group??{
    id:crypto.randomUUID(),kind,name:'',subject:'',capacity:null,teacherIds:[],studentIds:[],revision:0,archived:false,
  });
  const [roster,setRoster]=useState<'students'|'teachers'>('students');
  const [search,setSearch]=useState('');
  const [section,setSection]=useState('');
  const [onlySelected,setOnlySelected]=useState(false);
  const [archiving,setArchiving]=useState(false);
  const [error,setError]=useState('');
  const [sending,setSending]=useState(false);
  const house=kind==='house';
  const noun=descriptors[kind];
  const campus=data.campuses.find(c=>c.id===data.campusId);
  const title=archiving?'Archive '+noun+'?':group?'Manage '+group.name:'New '+noun;
  const students=roster==='students';
  const classes=new Map(data.students.map(person=>[person.classId,person.className]));
  const subjects=groupSubjects(data,kind);
  const eligibility=groupEligibility(data,draft);
  const taken=assignmentConflict(data,kind,draft.id,draft.subject);
  const count=draft.studentIds.length;
  const selected=new Set(students?draft.studentIds:draft.teacherIds);
  const full=draft.capacity!==null&&count>=draft.capacity;
  const over=draft.capacity===null?0:Math.max(0,count-draft.capacity);
  const stale=group&&data.groups.find(g=>g.id===group.id)?.revision!==group.revision;
  const conflict=draft.studentIds.find(id=>taken.has(id));
  const hint=stale?'This group changed. Close the editor and check the latest roster.':
    over?'Raise the student limit or remove '+over+(over===1?' student.':' students.'):
    eligibility.conflict??(conflict?'A selected student already belongs to '+taken.get(conflict)+(house?'. Deselect them.':'. Deselect them or change the subject.'):'');
  const options=students?data.students:data.teachers;
  const term=search.trim().toLowerCase();
  const choices=options.filter(person=>{
    if (onlySelected&&!selected.has(person.id)) return false;
    if (section&&'classId' in person&&person.classId!==section) return false;
    return person.name.toLowerCase().includes(term);
  });
  function edit(changes:Partial<AcademicGroup>) {
    setDraft(current=>({...current,...changes}));
    setError('');
  }
  function changeRoster(next:'students'|'teachers') {
    setRoster(next);setSearch('');setSection('');setOnlySelected(false);
  }
  async function save(event:FormEvent) {
    event.preventDefault();
    if (sending||stale||(!archiving&&hint)) return;
    setError('');
    try {
      const write=parseGroupWrite({
        action:archiving?'archive':group?'update':'create',
        values:{...draft,campusId:data.campusId},
      });
      const problem=groupConflict(data,write);
      if (problem) {setError(problem);return;}
      setSending(true);
      await request(groupEndpoint,{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({workspaceId,access,...write}),
      });
      onSaved((archiving?group?.name:draft.name.trim())+(archiving?' archived.':group?' updated.':' created.'));
    } catch (cause) {
      setError(cause instanceof Error?cause.message:'Unable to save this roster. Try again.');
      setSending(false);
    }
  }
  const saveDisabled=sending||stale||(!archiving&&(
    !!hint||!draft.name.trim()||(!house&&!draft.subject)||!draft.capacity||(group&&!groupChanged(group,draft))
  ));
  return <Modal title={title} eyebrow={campus?.name??''} returnFocus={returnFocus}
    className="agp-dialog" wide={!archiving} closeOnBackdrop={false} onClose={()=>{if(!sending)onClose();}}>
    <form className="modal-body agp-editor" onSubmit={save} inert={sending} data-ph-no-capture data-ph-no-record>
      {archiving?<p>Archiving <strong>{group?.name}</strong> ends all its assignments. Students keep their regular classes. You can still view the full history.</p>:<>
        <div className="agp-fields" data-house={house}>
          {!house&&<>
            <Field label={kind==='elective'?'Elective name':'Group name'}>
              <input required maxLength={100} placeholder={kind==='elective'?'e.g. Creative writing':'e.g. Maths workshop'} value={draft.name}
                onChange={e=>edit({name:e.target.value})}/>
            </Field>
            <Field label="Subject">
              <select value={draft.subject} required onChange={e=>edit({subject:e.target.value})}>
                <option value="">Choose a subject</option>
                {draft.subject&&!subjects.includes(draft.subject)&&<option disabled value={draft.subject}>{draft.subject} (unavailable)</option>}
                {subjects.map(subject=><option key={subject}>{subject}</option>)}
              </select>
            </Field>
          </>}
          <Field label="Student limit">
            <input type="number" required min={1} max={5000} step={1} placeholder="e.g. 30"
              value={draft.capacity??''} onChange={e=>edit({capacity:e.target.value?Number(e.target.value):null})}/>
          </Field>
          {house&&<p>Students can only join one house. Remove them from their current house before moving them.</p>}
        </div>
        <div className="agp-roster-heading">
          <div className="agp-switcher" role="group" aria-label="Roster">
            <button type="button" aria-label="Students" aria-pressed={students} onClick={()=>changeRoster('students')}>Students <span>{count}</span></button>
            <button type="button" aria-label="Teachers" aria-pressed={!students} onClick={()=>changeRoster('teachers')}>Teachers <span>{draft.teacherIds.length}</span></button>
          </div>
          <span role="status" data-full={full}>{draft.capacity===null?'Set a student limit':
            over?'Over capacity':full?'Full · '+count+' seats':(draft.capacity-count)+' of '+draft.capacity+' seats available'}</span>
        </div>
        <div className="agp-filters">
          <label className="agp-search"><Search size={15} aria-hidden="true"/><input type="search" placeholder={'Search '+roster} aria-label={'Search '+roster}
            onKeyDown={e=>{if(e.key==='Enter')e.preventDefault();}} value={search} onChange={e=>setSearch(e.target.value)}/></label>
          {students&&<select aria-label="Filter by class" value={section} onChange={e=>setSection(e.target.value)}>
            <option value="">All classes</option>
            {Array.from(classes,([id,label])=><option key={id} value={id}>{label}</option>)}
          </select>}
          <label className="agp-only"><input type="checkbox" checked={onlySelected} onChange={e=>setOnlySelected(e.target.checked)}/>Selected only</label>
        </div>
        <div className="agp-choices" role="group" aria-label={students?'Student roster':'Teacher roster'} data-lenis-prevent>
          {!choices.length&&<p className="agp-note">{options.length?'No matches. Check the search and filters.':students?
            'No enrolled students in classes at this campus.':'No active teachers assigned to this campus.'}</p>}
          {choices.map(person=>{
            const chosen=selected.has(person.id);
            const elsewhere=students?taken.get(person.id):undefined;
            const reason=students?eligibility.unavailable.get(person.id)??(elsewhere?'Already in '+elsewhere:undefined):undefined;
            const className='className' in person ? String(person.className) : '';
            const disabled=!chosen&&students&&(!!reason||full);
            return <label key={person.id} data-chosen={chosen} data-disabled={disabled}>
              <input type="checkbox" checked={chosen} disabled={disabled}
                aria-description={reason??(disabled?'Student limit reached':undefined)}
                aria-label={person.name+(className?' ('+className+')':'')} onChange={e=>{
                  const ids=Array.from(selected);
                  const next=e.target.checked?[...ids,person.id]:ids.filter(id=>id!==person.id);
                  edit(students?{studentIds:next}:{teacherIds:next});
                }}/>
              <strong>{person.name}</strong>
              {className&&<span>{className}</span>}
              {reason&&<small>{reason}</small>}
            </label>;
          })}
        </div>
      </>}
      {(error||(hint&&(!archiving||stale)))&&<p className="agp-error" role="alert">{error||hint}</p>}
      <div className="agp-submit">
        {group&&!house&&!archiving&&<button type="button" className="agp-danger" disabled={sending||stale}
          onClick={()=>{setError('');setArchiving(true);}}><Archive size={15} aria-hidden="true"/>Archive {noun}</button>}
        <button type="button" className="button" disabled={sending} onClick={()=>{
          if (archiving) {setError('');setArchiving(false);} else onClose();
        }}>{archiving?'Go back':'Cancel'}</button>
        <button type="submit" className="button primary" disabled={saveDisabled} aria-busy={sending}>
          {sending?'Saving…':archiving?'Confirm archive':group?'Save changes':'Create '+noun}
        </button>
      </div>
    </form>
  </Modal>;
}
