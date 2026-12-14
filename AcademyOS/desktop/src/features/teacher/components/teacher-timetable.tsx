'use client';
import {RecordFacts,RecordDate,SchoolHours} from '@/shared/ui/record-facts';
import {Fragment,useState} from 'react';
import {TeacherTabLink as Link} from './teacher-tab-link';
import {addDays,classById,monday,schedule} from '@/features/teacher/lib/model';
import {DashIcon as Icon} from '@/shared/ui/dashboard-icons';
import {useTeacher} from './teacher-context';
import {TeacherBadge,TeacherDialog,TeacherHeading,TeacherNotice,TeacherPanel} from './teacher-ui';
import {dateLabel} from '@/shared/lib/dates';

const days=['Monday','Tuesday','Wednesday','Thursday','Friday'];
export function TeacherTimetable(){
 const {state,update}=useTeacher(),[offset,setOffset]=useState(0),[day,setDay]=useState(0),[selected,setSelected]=useState<{classId:string;time:string;end:string;date:string}|null>(null);
 const start=addDays(monday(state.referenceDate),offset*7),group=selected?classById(selected.classId):undefined;
 return <><TeacherHeading eyebrow="A LITTLE RHYTHM FOR YOUR WEEK" title="My timetable" description="Select a period to see the class, room and lesson plan."><button type="button" className="button" onClick={()=>window.print()}><Icon name="download" size={15}/>Print timetable</button></TeacherHeading><div className="tr-toolbar"><div className="tr-week-switch"><button type="button" aria-label="Previous teaching week" onClick={()=>setOffset(value=>value-1)}><Icon name="arrow" size={16}/></button><span>{dateLabel(start)} – <RecordDate day={addDays(start,4)}/></span><button type="button" aria-label="Next teaching week" onClick={()=>setOffset(value=>value+1)}><Icon name="arrow" size={16}/></button>{offset!==0&&<button type="button" className="text-button" onClick={()=>setOffset(0)}>This week</button>}</div><TeacherBadge tone="neutral">Published schedule · Preview</TeacherBadge></div>
  <div className="tr-segments tr-day-tabs" aria-label="Timetable day">{days.map((name,index)=><button type="button" key={name} aria-pressed={day===index} onClick={()=>setDay(index)}>{name.slice(0,3)} {new Date(addDays(start,index)+'T12:00:00Z').getUTCDate()}</button>)}</div>
  <TeacherPanel title="Mathematics timetable" description="Main campus · All assigned classes" className="tr-mobile-timetable"><div className="tr-table-scroll"><div className="tr-timetable"><div className="tr-timetable-head">Period</div>{days.map((name,index)=><div className="tr-timetable-head" key={name}>{name}<strong>{dateLabel(addDays(start,index))}</strong></div>)}{schedule.map(slot=><Fragment key={slot.time}><div className="tr-timetable-time"><SchoolHours from={slot.time}/><small>to <SchoolHours from={slot.end}/></small></div>{slot.classes.map((id,index)=>{const group=classById(id||'');return <div key={index}>{group?<button type="button" className={'tr-timetable-slot '+group.tone} aria-label={days[index]+' '+slot.time+' '+group.name} onClick={()=>setSelected({classId:group.id,time:slot.time,end:slot.end,date:addDays(start,index)})}><strong>{group.name}</strong>{group.subject}<br/>{group.room}</button>:<span className="tr-planning-slot">Planning time</span>}</div>})}</Fragment>)}</div></div>
   <div className="tr-mobile-day-schedule"><div className="tr-schedule-list">{schedule.map(slot=>{const group=classById(slot.classes[day]||'');return <div className="tr-schedule-row" key={slot.time}><div className="tr-schedule-time"><SchoolHours from={slot.time}/><small>to <SchoolHours from={slot.end}/></small></div><div className={'tr-schedule-detail '+(group?.tone||'')}><strong>{group?.name||'Planning time'}</strong><p>{group?group.subject+' · '+group.room:'No class scheduled.'}</p></div>{group&&<button type="button" className="icon-button" aria-label={'Open '+group.name+' at '+slot.time} onClick={()=>setSelected({classId:group.id,time:slot.time,end:slot.end,date:addDays(start,day)})}><Icon name="arrow" size={15}/></button>}</div>})}</div></div>
   <div className="tr-cover"><div><strong>Cover request · Grade 6 A</strong><RecordFacts items={[
    ['Cover date',<RecordDate key="date" day={addDays(monday(state.referenceDate),1)}/>],
    ['Time',<SchoolHours key="time" from="09:20" to="10:05"/>],['Room','201'],
   ]}/></div>{state.cover==='Pending'?<div><button type="button" className="button" onClick={()=>update(current=>({...current,cover:'Declined'}),'Cover request declined in this preview.')}>Decline</button><button type="button" className="button primary" onClick={()=>update(current=>({...current,cover:'Accepted'}),'Cover accepted in this preview. Temporary access is limited to this session.')}>Accept cover<Icon name="check" size={14}/></button></div>:<TeacherBadge tone={state.cover==='Accepted'?'sage':'neutral'}>{state.cover}</TeacherBadge>}</div>
  </TeacherPanel><div className="tr-section-space"><TeacherNotice>The academic coordinator publishes your schedule. Your response to this cover request stays in the preview.</TeacherNotice></div>
  {group&&selected&&<TeacherDialog title={group.name+' · Mathematics'} onClose={()=>setSelected(null)}><RecordFacts items={[
    ['Class date',<time key="date" dateTime={selected.date}>{dateLabel(selected.date,{weekday:'long',day:'numeric',month:'long',year:'numeric'})}</time>],
    ['Class time',<SchoolHours key="time" from={selected.time} to={selected.end}/>],
    ['Location',group.room],['Campus','Main campus'],['Current unit',group.unit],
    ['Lesson plan',state.lessons.find(lesson=>lesson.classId===group.id&&lesson.date===selected.date)?.title || 'No plan for this date'],
   ]}/><div className="tr-dialog-actions"><Link href={'/teacher/lessons?class='+group.id} className="button">Open lesson plans<Icon name="book" size={15}/></Link><Link href={'/teacher/attendance?class='+group.id} className="button primary">Take attendance<Icon name="arrow" size={15}/></Link></div></TeacherDialog>}
 </>;
}
