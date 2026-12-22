'use client';
import {GooeySearch} from '@/shared/ui/gooey-search';
import {useId,useMemo,useState,type FormEvent} from 'react';
import {ChevronDown,DoorOpen,GraduationCap,MapPin,Pencil,Trash2,UsersRound} from 'lucide-react';
import './workspace-classes.css';
import {useSetup} from './setup-context';
import {Empty,Field,Modal,SectionTitle} from '@/shared/ui/primitives';
import {Icon} from '@/shared/ui/icons';
import {id,type SchoolClass} from '@/features/school-setup/lib/model';
import {assignableStudents,classSeats,maxClassSeats,memberName,removeClass,saveClass,schoolClassName} from '@/features/school-setup/lib/classes';
import {subjectsForGrade} from '@/features/school-setup/lib/subject-profiles';
import {eligibleTeachers} from '@/features/school-setup/lib/teacher-allocations';
import {classStaffError} from '@/features/school-setup/lib/class-staff';

type Draft={
 id?:string;grade:string;section:string;stream:string;room:string;campusId:string;classTeacherId:string;
 subjectTeachers:{memberId:string;subject:string}[];studentIds:string[];
 seatCapacity:string;rteReservedSeats:string;rteStudentIds:string[];
};

const emptyDraft=(grade=''):Draft=>({
 grade,section:'',stream:'',room:'',campusId:'',classTeacherId:'',subjectTeachers:[],studentIds:[],
 seatCapacity:'',rteReservedSeats:'',rteStudentIds:[],
});

function ClassRoster({ids,names}:{ids:string[];names:ReadonlyMap<string,string>}) {
 const [showAll,setShowAll]=useState(false);
 const rosterId=useId();
 const visible=showAll?ids:ids.slice(0,4);
 return <div className="wc-roster">
  <div className="wc-roster-heading">
   <h4>Students</h4>
   {ids.length>4&&<button type="button" className="text-button" aria-expanded={showAll} aria-controls={rosterId}
    onClick={()=>setShowAll(value=>!value)}>
    {showAll?'Show fewer':'Show all '+ids.length}<ChevronDown size={14} aria-hidden="true"/>
   </button>}
  </div>
  {ids.length?<ul id={rosterId} tabIndex={showAll?0:undefined} aria-label="Class roster">
   {visible.map(id=>{
    const name=names.get(id);
    const initials=name?.trim().split(/\s+/).slice(0,2).map(part=>Array.from(part)[0]).join('').toUpperCase();
    return <li key={id}><span aria-hidden="true">{initials||'?'}</span>{name||'Student unavailable'}</li>;
   })}
  </ul>:<p>No students assigned yet.</p>}
 </div>;
}

export function WorkspaceClasses({initialClass}:{initialClass?:string}={}){
 const {state,update,saving,storageError}=useSetup();
 const [selectedClass,setSelectedClass]=useState(initialClass);
 const classes=state.classes||[];
 const studentNames=useMemo(()=>new Map(state.students.map(student=>[student.id,student.name])),[state.students]);
 const selected=classes.find(group=>group.id===selectedClass);
 const visibleClasses=selected?[selected]:classes;
 const [draft,setDraft]=useState<Draft|null>(null);
 const [error,setError]=useState('');
 const [confirmDelete,setConfirmDelete]=useState('');
 const [studentQuery,setStudentQuery]=useState('');

 function openNew(){setConfirmDelete('');setError('');setStudentQuery('');setDraft(emptyDraft(state.academic.grades[0]||''))}
 function openEdit(schoolClass:SchoolClass){
  setConfirmDelete('');
  setError('');
  setStudentQuery('');
  setDraft({
   id:schoolClass.id,grade:schoolClass.grade,section:schoolClass.section,stream:schoolClass.stream||'',room:schoolClass.room||'',
   campusId:schoolClass.campusId||'',classTeacherId:schoolClass.classTeacherId||'',
   subjectTeachers:(schoolClass.subjectTeachers||[]).map(teacher=>({...teacher})),studentIds:[...(schoolClass.studentIds||[])],
   seatCapacity:String(schoolClass.seatCapacity??''),rteReservedSeats:String(schoolClass.rteReservedSeats??''),
   rteStudentIds:[...(schoolClass.rteStudentIds??[])],
  });
 }

 function save(event:FormEvent){
  event.preventDefault();
  if(!draft||saving||storageError)return;
  const schoolClass:SchoolClass={
   id:draft.id||id(),grade:draft.grade,section:draft.section,stream:draft.stream,room:draft.room,
   campusId:draft.campusId||undefined,classTeacherId:draft.classTeacherId||undefined,
   subjectTeachers:draft.subjectTeachers.filter(teacher=>teacher.memberId&&teacher.subject.trim()),studentIds:draft.studentIds,
   seatCapacity:draft.seatCapacity===''?undefined:Number(draft.seatCapacity),
   rteReservedSeats:draft.rteReservedSeats===''?undefined:Number(draft.rteReservedSeats),
   rteStudentIds:draft.rteStudentIds.length?draft.rteStudentIds:undefined,
  };
  try{
   const issue=classStaffError(saveClass(state,schoolClass),state);
   if(issue){setError(issue);return}
  }catch(e){setError((e as Error).message);return}
  update(s=>saveClass(s,schoolClass),`Class ${schoolClassName(schoolClass)} saved.`,false);
  setDraft(null);
 }

 function remove(classId:string,name:string){
  if(confirmDelete!==classId){setConfirmDelete(classId);return}
  update(s=>removeClass(s,classId),`Class ${name} removed. Its students are unassigned again.`,false);
  setConfirmDelete('');
 }

 const eligible=draft?assignableStudents(state,draft.id):[];
 const subjects=draft?subjectsForGrade(state.academic,draft.grade):[];
 const teachers=draft?eligibleTeachers(state,draft):[];
 function teacherOptions(current:string){
  return <>
   {current&&!teachers.some(member=>member.id===current)&&
    <option value={current} disabled>{memberName(state,current)||'Unavailable'} (existing assignment)</option>}
   {teachers.map(member=><option key={member.id} value={member.id}>{member.name} · {member.role}</option>)}
  </>;
 }
 const candidates=eligible.filter(student=>(student.name+' '+student.admissionNo+' '+student.grade).toLowerCase().includes(studentQuery.toLowerCase()));
 const placedElsewhere=state.students.filter(person=>!person.graduatedOn).length-eligible.length;

 return <section className="wc-section" id="school-classes">
  <SectionTitle title="Classes & rosters" description="Each student can belong to one class at a time.">
   <button type="button" className="button primary" onClick={openNew} disabled={saving||storageError}><Icon name="plus" size={16}/>New class</button>
  </SectionTitle>
  {selected&&<button type="button" className="text-button" onClick={()=>setSelectedClass(undefined)}>Show all classes</button>}
  {visibleClasses.length?<div className="wc-grid">{visibleClasses.map(schoolClass=>{
   const teacherName=memberName(state,schoolClass.classTeacherId);
   const campus=state.campuses.find(item=>item.id===schoolClass.campusId);
   const seats=classSeats(schoolClass);
   const name=schoolClassName(schoolClass);
   const roster=schoolClass.studentIds??[];
   const count=roster.length;
   return <article className="wc-card" key={schoolClass.id} aria-label={name}>
    <header className="wc-card-head">
     <span className="wc-class-icon"><GraduationCap size={21} aria-hidden="true"/></span>
     <div className="wc-class-title">
      <h3>{name}</h3>
      {(campus||schoolClass.room)&&<div className="wc-location">
       {campus&&<span><MapPin size={13} aria-hidden="true"/>{campus.name}</span>}
       {schoolClass.room&&<span><DoorOpen size={13} aria-hidden="true"/>{schoolClass.room}</span>}
      </div>}
     </div>
     <span className="wc-class-count"><UsersRound size={14} aria-hidden="true"/>{count} {count===1?'student':'students'}</span>
    </header>
    <div className="wc-faculty">
     <div className="wc-lead"><span>Class teacher</span><strong>{teacherName||'Not assigned'}</strong></div>
     {!!schoolClass.subjectTeachers?.length&&<div className="wc-subjects">
      <div className="wc-subject-head" aria-hidden="true"><span>Subject</span><span>Teacher</span></div>
      <dl aria-label="Subject teachers">
       {schoolClass.subjectTeachers.map((teacher,index)=><div key={index}>
        <dt>{teacher.subject}</dt><dd>{memberName(state,teacher.memberId)||'Not assigned'}</dd>
       </div>)}
      </dl>
     </div>}
    </div>
    {seats.capacity!==null&&<dl className="wc-seat-summary">
     <div><dt>Admission seats</dt><dd>{seats.full?'Full':seats.available+' available'} · {seats.capacity} total</dd></div>
     {seats.rteReserved>0&&<div><dt>RTE seats</dt><dd>{seats.rteAvailable} of {seats.rteReserved} available</dd></div>}
    </dl>}
    <ClassRoster ids={roster} names={studentNames}/>
    <footer className="wc-card-actions">
     {confirmDelete===schoolClass.id?<div className="wc-delete-confirm">
      <p role="alert">Delete {name}?{count>0?' Students will stay in the school but lose this class assignment.':''}</p>
      <button type="button" className="button" onClick={()=>setConfirmDelete('')}>Cancel</button>
      <button type="button" className="button danger" disabled={saving||storageError} onClick={()=>remove(schoolClass.id,name)}>Confirm delete</button>
     </div>:<>
      <button type="button" className="button wc-edit" disabled={saving||storageError} onClick={()=>openEdit(schoolClass)}><Pencil size={14} aria-hidden="true"/>Edit class</button>
      <button type="button" className="text-button danger-text" disabled={saving||storageError} onClick={()=>remove(schoolClass.id,name)}><Trash2 size={15} aria-hidden="true"/>Delete</button>
     </>}
    </footer>
   </article>})}</div>
  :<Empty title="No classes yet" body="Create your first class to build a roster from your student records and assign its teachers."/>}
  {draft&&<Modal wide title={draft.id?`Edit ${schoolClassName(draft)}`:'Create a class'} onClose={()=>setDraft(null)}>
   <form onSubmit={save}><div className="modal-body">
    <div className="form-grid">
     <Field label="Grade"><select value={draft.grade} onChange={e=>setDraft({...draft,grade:e.target.value})} required>
      {!state.academic.grades.includes(draft.grade)&&draft.grade&&<option value={draft.grade}>{draft.grade}</option>}
      {state.academic.grades.map(grade=><option key={grade} value={grade}>{grade}</option>)}
     </select></Field>
     <Field label="Section" hint="For example A, B or Blue"><input value={draft.section} onChange={e=>setDraft({...draft,section:e.target.value})} required maxLength={20} placeholder="A"/></Field>
     <Field label="Room (optional)"><input value={draft.room} onChange={e=>setDraft({...draft,room:e.target.value})} maxLength={60} placeholder="Room 201"/></Field>
     <Field label="Campus (optional)"><select value={draft.campusId} onChange={e=>setDraft({...draft,campusId:e.target.value})}>
      <option value="">Any campus</option>
      {state.campuses.map(campus=><option key={campus.id} value={campus.id}>{campus.name}</option>)}
     </select></Field>
     <Field label="Stream (optional)"><input value={draft.stream} onChange={e=>setDraft({...draft,stream:e.target.value})}
      maxLength={40} placeholder="Science"/></Field>
     <Field label="Seat capacity" hint="Leave blank if your school hasn’t set a limit."><input type="number" min={0} max={maxClassSeats}
      step={1} value={draft.seatCapacity} onChange={e=>setDraft({...draft,seatCapacity:e.target.value})}/></Field>
     <Field label="Reserved RTE seats" hint="These seats are part of the total capacity."><input type="number" min={0} max={maxClassSeats}
      step={1} value={draft.rteReservedSeats} onChange={e=>setDraft({...draft,rteReservedSeats:e.target.value})}/></Field>
     <Field label="Class teacher (optional)"><select value={draft.classTeacherId} onChange={e=>setDraft({...draft,classTeacherId:e.target.value})}>
      <option value="">Not assigned yet</option>
      {teacherOptions(draft.classTeacherId)}
     </select></Field>
    </div>
    <div>
     <p>{!draft.campusId?'Choose a campus to assign teachers.':!teachers.length?'Assign active teachers to this campus in School locations first.':
      'Changes here take effect immediately. Use Teacher allocations to set dates and weekly workloads.'}</p>
     <span className="wc-label">Subject teachers</span>
     {draft.subjectTeachers.map((teacher,index)=><div className="wc-teacher-row" key={index}>
      <select aria-label="Subject teacher" value={teacher.memberId} onChange={e=>setDraft({...draft,subjectTeachers:draft.subjectTeachers.map((item,i)=>i===index?{...item,memberId:e.target.value}:item)})}>
       <option value="">Choose a teacher</option>
       {teacherOptions(teacher.memberId)}
      </select>
      <select aria-label="Subject" value={teacher.subject} onChange={e=>setDraft({...draft,subjectTeachers:draft.subjectTeachers.map((item,i)=>i===index?{...item,subject:e.target.value}:item)})}>
       <option value="">Choose a subject</option>
       {teacher.subject&&!subjects.includes(teacher.subject)&&<option value={teacher.subject} disabled>{teacher.subject} (not offered)</option>}
       {subjects.map(subject=><option key={subject} value={subject}>{subject}</option>)}
      </select>
      <button type="button" className="text-button danger-text" onClick={()=>setDraft({...draft,subjectTeachers:draft.subjectTeachers.filter((_,i)=>i!==index)})}>Remove</button>
     </div>)}
     {subjects.length?<button type="button" className="text-button" onClick={()=>setDraft({...draft,subjectTeachers:[...draft.subjectTeachers,{memberId:'',subject:''}]})}><Icon name="plus" size={14}/>Add a subject teacher</button>
      :<p className="muted small">Offer subjects for this grade in Academic year to assign subject teachers.</p>}
    </div>
    <div>
     <span className="wc-label">Students · {draft.studentIds.length} selected</span>
     <GooeySearch className="wc-search" type="search" aria-label="Search students" placeholder="Search by name, admission number or grade" value={studentQuery} onChange={e=>setStudentQuery(e.target.value)}/>
     {candidates.length?<div className="wc-students">{candidates.map(student=>{
      const checked=draft.studentIds.includes(student.id);
      const rte=draft.rteStudentIds.includes(student.id);
      return <div key={student.id} className={'wc-student'+(checked?' checked':'')}>
       <label className="wc-roster-choice">
        <input type="checkbox" checked={checked} onChange={()=>setDraft({...draft,
         studentIds:checked?draft.studentIds.filter(studentId=>studentId!==student.id):[...draft.studentIds,student.id],
         rteStudentIds:checked?draft.rteStudentIds.filter(studentId=>studentId!==student.id):draft.rteStudentIds,
        })}/>
        <span><strong>{student.name}</strong><small>{student.admissionNo} · {student.grade}</small></span>
       </label>
       {checked&&(Number(draft.rteReservedSeats)>0||rte)&&<label className="wc-rte-choice">
        <input type="checkbox" checked={rte} aria-label={'RTE seat for '+student.name} onChange={()=>setDraft({...draft,
         rteStudentIds:rte?draft.rteStudentIds.filter(studentId=>studentId!==student.id):[...draft.rteStudentIds,student.id],
        })}/> RTE seat
       </label>}
      </div>})}</div>
     :<p className="muted small">{state.students.length?'No available students match your search.':'There are no student records yet. Import students from People & invitations first.'}</p>}
     {placedElsewhere>0&&<p className="muted small">{placedElsewhere} {placedElsewhere===1?'student is':'students are'} already placed in another class and cannot be selected here.</p>}
    </div>
    {error&&<p className="error" role="alert">{error}</p>}
    <div className="form-actions"><span className="small muted">Changes save to the school workspace.</span><button type="submit" className="button primary" disabled={saving||storageError}>{draft.id?'Save changes':'Create class'}<Icon name="arrow" size={16}/></button></div>
   </div></form>
  </Modal>}
 </section>;
}
