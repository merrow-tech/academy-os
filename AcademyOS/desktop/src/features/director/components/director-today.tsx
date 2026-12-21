'use client';

import {SchoolHours} from '@/shared/ui/record-facts';

import Link from 'next/link';
import {useEffect,useState,type ComponentProps} from 'react';
import {
  Activity, ArrowRight, CalendarOff, ChevronRight, CircleCheck,
  ArrowUpRight, BookOpen, Building2, CalendarClock, ClipboardCheck, Clock3, FileCheck2,
  ListChecks, NotebookPen, Presentation, RefreshCw, Send, UsersRound,
} from 'lucide-react';
import {directorCampus,directorCampusAttendance,directorHolidays,type DailyAttendance,type DirectorAbsences,type DirectorDay,type DirectorPeriod} from '@/features/director/lib/director-today';
import {dateLabel} from '@/shared/lib/dates';
import {schoolAdminRole} from '@/features/people/lib/workspace-roles';
import {academicRequest,useAcademicResource} from '@/shared/hooks/use-academic-resource';
import {Card,DataTable,EmptyState,PageHeader,StatusChip,type StatusTone} from '@/shared/ui/workspace-surface';
import {AppError,AppLoading,SummaryStrip} from '@/shared/ui/workspace-data';
import {Modal} from '@/shared/ui/primitives';
import {DirectorSyllabusCoverage} from './syllabus-coverage';
import './director-overview.css';

const endpoint = '/api/staff/director-today';
const sections = {
  today:'Today',
  'classes-today':'Classes today',
  'attendance-by-campus':'Attendance by campus',
  'teacher-activity':'Teacher activity',
};
export type DirectorDaySection = keyof typeof sections;
type DirectorDayPage = Exclude<DirectorDaySection,'today'>|'marks-windows'|'assigned-work';
type DirectorDayHref = (page:DirectorDayPage,params?:Record<string,string>)=>string;
const filters = [
  {id:'all',label:'Full day'},{id:'live',label:'Live now'},{id:'not-submitted',label:'Attendance overdue'},
] as const;
type PeriodFilter = (typeof filters)[number]['id'];
const periodsPageSize = 12;
const attendanceCategories = ['present','late','absent','excused'] as const;
const recordedCount = (counts:DailyAttendance) => attendanceCategories.reduce((sum,key)=>sum+counts[key],0);

function DirectorLink({href,...props}:Omit<ComponentProps<'a'>,'href'>&{href:string}) {
  const Anchor = href.startsWith('#')?'a':Link;
  return <Anchor href={href} {...props}/>;
}

function ViewLink({href,children}:{href:string;children:string}) {
  return <DirectorLink className="director-view-link" href={href}>{children}<ArrowRight size={15} aria-hidden="true"/></DirectorLink>;
}

export function DirectorToday({workspaceId,section='today',campus,teacher,filter}:{
  workspaceId:string;
  section?:DirectorDaySection;
  campus?:string;
  teacher?:string;
  filter?:string;
}) {
  const resource = useAcademicResource<DirectorDay>(endpoint+'?'+new URLSearchParams({workspaceId}),true);
  const {reload} = resource;
  useEffect(()=>{
    const timer = window.setInterval(()=>{if (!document.hidden) reload()},60_000);
    function resume() {if (!document.hidden) reload()}
    document.addEventListener('visibilitychange',resume);
    return ()=>{
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange',resume);
    };
  },[reload]);
  return <div className="director-page">
    {resource.data ? <DirectorDayView day={resource.data} section={section}
      campus={campus} teacher={teacher} initialFilter={filter} refresh={reload} refreshing={resource.loading} workspaceId={workspaceId}
      readAbsences={period=>academicRequest<DirectorAbsences>(endpoint,{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({workspaceId,periodId:period.id}),
      })}/>
      : <PageHeader title={sections[section]}/>}
    {resource.loading && !resource.data && <AppLoading label="Loading school activity…"/>}
    {resource.error && <AppError title="School activity could not be loaded" message={resource.error} onRetry={reload}/>}
  </div>;
}

export function DirectorDayView({day,workspaceId,section,campus,teacher,initialFilter,refresh,refreshing,previewHref,readAbsences}:{
  day:DirectorDay;
  workspaceId?:string;
  section:DirectorDaySection;
  campus?:string;
  teacher?:string;
  initialFilter?:string;
  refresh?:()=>void;
  refreshing?:boolean;
  previewHref?: (page:DirectorDayPage,query:URLSearchParams)=>string;
  readAbsences?: (period:DirectorPeriod)=>Promise<DirectorAbsences>;
}) {
  const [preferredCampus,setCampus] = useState(campus??'');
  const [filter,setFilter] = useState<PeriodFilter>(filters.find(item=>item.id===initialFilter)?.id??'all');
  const [periodLimit,setPeriodLimit] = useState(periodsPageSize);
  const [preferredTeacher,setTeacher] = useState(teacher??'');
  const [teacherLimit,setTeacherLimit] = useState(10);
  const [absences,setAbsences] = useState<{period:DirectorPeriod;loading:boolean;result?:DirectorAbsences;error?:string}>();
  const campusId = day.campuses.some(item=>item.id===preferredCampus)?preferredCampus:'';
  const view = directorCampus(day,campusId);
  const holidays = directorHolidays(day,campusId);
  const teacherId = view.teachers.some(item=>item.id===preferredTeacher)?preferredTeacher:'';
  const date = dateLabel(day.date,{weekday:'long',day:'numeric',month:'long',year:'numeric'});
  const className = (classId:string) => day.classes[classId]?.name??'Former class';
  const teacherName = (id:string) => day.teachers[id]??'Former staff member';
  const matchesCampus = (item:{classId:string}) => !campusId || day.classes[item.classId]?.campusId===campusId;
  const hasHomework = day.homework.some(matchesCampus);
  const hasMarks = day.marks.some(matchesCampus);

  function href(page:DirectorDayPage,params:Record<string,string>={}) {
    const query = new URLSearchParams(params);
    if (campusId && !query.has('campus')) query.set('campus',campusId);
    if (previewHref) return previewHref(page,query);
    return '/director/'+page+(query.size?'?'+query:'');
  }

  function selectCampus(id:string) {
    setCampus(id);
    setPeriodLimit(periodsPageSize);
    setTeacher('');
    setTeacherLimit(10);
  }

  async function loadAbsences(period:DirectorPeriod) {
    if (!readAbsences) return;
    setAbsences({period,loading:true});
    try {
      const result = await readAbsences(period);
      setAbsences({period,loading:false,result});
    } catch (error) {
      setAbsences({period,loading:false,error:error instanceof Error?error.message:'The absent students list is unavailable.'});
    }
  }

  function renderPeriods(periods:DirectorPeriod[],summary:boolean) {
    return <ul className="director-periods">{periods.map(period=>{
      const instructor = period.coverTeacherId??period.teacherId;
      const running = period.startsAt<=day.time && period.endsAt>day.time;
      const finalized = period.register==='finalized';
      const register = finalized?'Attendance submitted':day.time>=period.endsAt?
        (period.register==='draft'?'Attendance overdue (draft)':'Attendance overdue'):
        period.register==='draft'?'Attendance saved as draft':day.time<period.startsAt?'Scheduled':'Attendance pending';
      const campusName=day.campuses.find(c=>c.id===day.classes[period.classId]?.campusId)?.name;
      const tone = finalized?'good':day.time>=period.endsAt?'warning':'neutral';
      return <li key={period.id}>
        <span className="director-period-time"><SchoolHours from={period.startsAt} to={period.endsAt}/></span>
        <div className="director-period-detail">
          <strong>{className(period.classId)} · {period.subject}</strong>
          <small>{[!campusId&&campusName,period.room||'Room not assigned',running&&!summary&&'In session'].filter(Boolean).join(' · ')}</small>
          <DirectorLink className="director-text-link" href={href('teacher-activity',{teacher:instructor})}>
            {teacherName(instructor)}{period.coverTeacherId?' covering for '+teacherName(period.teacherId):''}
          </DirectorLink>
        </div>
        <div className="director-period-status">
          <StatusChip tone={tone} title={finalized?'The teacher submitted attendance for this class.':undefined}>{register}</StatusChip>
          {!summary && finalized && <dl className="period-counts">
            {attendanceCategories.map(key=><div key={key}><dt>{key}</dt><dd>{period.counts[key]}</dd></div>)}
          </dl>}
          {!summary && readAbsences && finalized && period.counts.absent>0 && day.classes[period.classId] &&
            <button className="director-text-link" type="button" aria-label={'View absences for '+className(period.classId)+' '+period.subject+' at '+period.startsAt}
              onClick={()=>void loadAbsences(period)}>View absences</button>}
        </div>
      </li>;
    })}</ul>;
  }

  function noPeriods() {
    const holiday = holidays.find(item=>item.date===day.date);
    if (!day.periods.length || holiday) return <TimetableEmpty workspaceId={workspaceId} holiday={holiday?.name}/>;
    return <EmptyState icon={CalendarOff} title="No periods scheduled for this campus">Choose another campus or view all campuses.</EmptyState>;
  }

  const counts = [
    {label:'Homework published',value:hasHomework?view.homework.published:null,icon:Send},
    {label:'Homework due today',value:hasHomework?view.homework.due:null,icon:CalendarClock},
    {label:'Homework graded',value:hasHomework?view.homework.graded:null,icon:ListChecks},
    {label:'Marks sheets submitted',value:hasMarks?view.marks.submitted:null,icon:FileCheck2},
  ];
  const shownPeriods = filter==='live'?view.live:filter==='not-submitted'?view.late:view.periods;
  const shownTeachers = teacherId?view.teachers.filter(item=>item.id===teacherId):view.teachers;
  const recorded = recordedCount(view.attendance);
  const hasAttendance = recorded>0;
  const onSite = view.attendance.present+view.attendance.late;
  const firstLate=view.late[0];
  const followUps = [
    {count:view.late.length,label:view.late.length===1?'class missing attendance':'classes missing attendance',
      hint:firstLate?<>{className(firstLate.classId)} · {firstLate.subject} ended at <SchoolHours from={firstLate.endsAt}/>. {teacherName(firstLate.coverTeacherId??firstLate.teacherId)} still needs to submit attendance.</>:null,
      tone:'warning',status:'View classes',href:href('classes-today',{view:'not-submitted'})},
    {count:view.marks.overdue,label:view.marks.overdue===1?'marks deadline missed':'marks deadlines missed',hint:'Check which teachers still need to submit marks.',tone:'critical',status:'Overdue',href:href('marks-windows')},
    {count:view.marks.due,label:view.marks.due===1?'marks deadline today':'marks deadlines today',hint:'Review how many marks teachers have entered.',tone:'warning',status:'Due today',href:href('marks-windows')},
  ] as const;
  const alerts = followUps.filter(item=>item.count>0);

  const controls = <>
        {day.campuses.length>0 && <label className="director-filter">Campus
          <select aria-label="Campus" value={campusId} onChange={event=>selectCampus(event.target.value)}>
            <option value="">All campuses</option>
            {day.campuses.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>}
        {refresh && <button className="director-button" type="button" disabled={refreshing} aria-busy={refreshing} onClick={refresh}>
          <RefreshCw size={16} aria-hidden="true"/>{refreshing?'Refreshing…':'Refresh'}
        </button>}
  </>;
  const description = <>{previewHref && <>Sample data · </>}<time dateTime={day.date}>{date}</time> · <SchoolHours from={day.time}/> school time</>;

  if (section==='today') {
    const Heading=previewHref?'h2':'h1';
    const upcoming=view.periods.filter(period=>period.startsAt>day.time).sort((a,b)=>a.startsAt.localeCompare(b.startsAt));
    const tiles = [
      {label:hasAttendance?'Present or late':'Students enrolled',icon:UsersRound,
        value:hasAttendance?onSite:view.students,href:href('attendance-by-campus'),
          note:hasAttendance?`Of ${recorded.toLocaleString('en-IN')} students marked`:'Awaiting attendance'},
      {label:'Classes in session',icon:Presentation,value:view.live.length,href:href('classes-today',{view:'live'}),
        note:view.periods.length?`${view.periods.length} ${view.periods.length===1?'period':'periods'} scheduled today`:'No periods scheduled'},
      {label:'Attendance overdue',icon:ClipboardCheck,value:view.late.length,href:href('classes-today',{view:'not-submitted'}),
        note:view.late.length?(view.late.length===1?'Class missing attendance':'Classes missing attendance'):view.periods.some(p=>p.endsAt<=day.time)?'Attendance up to date':'None due yet',urgent:!!view.late.length},
      {label:'Marks deadlines today',icon:NotebookPen,value:view.marks.due,href:href('marks-windows'),
        note:view.marks.overdue?`${view.marks.overdue} overdue`:hasMarks?'None overdue':'No assessments scheduled',urgent:!!view.marks.overdue},
    ];
    return <div className="director-overview">
      <header className="day-heading">
        <div className="day-date">
          <div className="day-calendar" aria-hidden="true"><span>{dateLabel(day.date,{month:'short'})}</span>{Number(day.date.slice(-2))}</div>
          <div><Heading>Today</Heading><p>{description}</p></div>
        </div>
        <div className="day-controls">{controls}</div>
      </header>
      <nav aria-label="Today at a glance" className="day-metrics">
        {tiles.map(({icon:Icon,...tile})=><DirectorLink key={tile.href} href={tile.href} className="day-metric">
          <span><Icon size={17} aria-hidden="true"/>{tile.label}<ArrowUpRight size={15} aria-hidden="true"/></span>
          <strong>{tile.value.toLocaleString('en-IN')}</strong>
          <small data-urgent={tile.urgent||undefined}>{tile.note}</small>
        </DirectorLink>)}
      </nav>

      <div className="day-panels">
        <Card title="Classes now" action={<ViewLink href={href('classes-today')}>View schedule</ViewLink>}>
          {view.live.length ? renderPeriods(view.live.slice(0,5),true)
            : upcoming.length ? <EmptyState icon={Clock3} title="Next class today">
              <SchoolHours from={upcoming[0].startsAt}/> · {className(upcoming[0].classId)} · {upcoming[0].subject}
            </EmptyState>
            : view.periods.length ? <EmptyState icon={Clock3} title="Classes have finished for today">View the schedule to review completed periods.</EmptyState>
            : <div className="day-no-classes">{noPeriods()}<SchoolIllustration/></div>}
        </Card>
        <Card title="Needs attention">
          {alerts.length ? <ul className="director-alerts">{alerts.map(item=><li key={item.label}>
            <DirectorLink className="director-alert-link" href={item.href}>
              <span><strong>{item.count} {item.label}</strong><small>{item.hint}</small></span>
              <StatusChip tone={item.tone}>{item.status}</StatusChip>
            </DirectorLink>
          </li>)}</ul> : <div className="day-clear"><EmptyState icon={CircleCheck} title="All clear">
            No attendance or marks follow-ups right now.
          </EmptyState></div>}
        </Card>

        <Card title="Attendance by campus" action={<ViewLink href={href('attendance-by-campus')}>View attendance</ViewLink>}>
          <CampusOverview day={day} campusId={campusId}/>
        </Card>
        <Card title="Teacher activity" action={<ViewLink href={href('teacher-activity')}>View activity</ViewLink>}>
          {hasHomework||hasMarks?<dl className="day-teacher-totals">
            {counts.map(({label,value,icon:Icon})=><div key={label}>
              <dt><Icon size={16} aria-hidden="true"/>{label}</dt>
              <dd>{value??<small>No records</small>}</dd>
            </div>)}
          </dl>:<EmptyState icon={BookOpen} title="No submissions yet">
            Homework and marks will appear here as teachers submit them.
          </EmptyState>}
        </Card>
      </div>
    </div>;
  }

  const SectionIcon = {'classes-today':Presentation,'attendance-by-campus':ClipboardCheck,'teacher-activity':Activity}[section];
  return <>
    <PageHeader title={sections[section]} headingLevel={previewHref?2:1} description={description} actions={controls}
      icon={<SectionIcon size={24} strokeWidth={1.75}/>}/>
    {section==='classes-today' && <>
      <SummaryStrip label="Today’s periods" entries={[
        {label:'Scheduled periods',icon:'calendar',value:view.periods.length,note:'Full day'},
        {label:'In session',icon:'book',value:view.live.length,note:'Classes running now'},
        {label:'Attendance overdue',value:view.late.length,note:'Missing after class ended',tone:view.late.length?'warning':undefined},
        {label:'Classes with cover',icon:'people',value:view.periods.filter(period=>period.coverTeacherId).length,note:'With a substitute teacher'},
      ]}/>
      <Card title="Period schedule" action={<div className="director-filters" role="group" aria-label="Period view">
        {filters.map(item=><button key={item.id} type="button" aria-pressed={filter===item.id}
          onClick={()=>{setFilter(item.id);setPeriodLimit(periodsPageSize)}}>{item.label}</button>)}
      </div>}>
        {shownPeriods.length ? renderPeriods(shownPeriods.slice(0,periodLimit),false)
          : !view.periods.length ? noPeriods()
          : filter==='live' ? <EmptyState icon={Clock3} title="No classes are in session" action={
            <button type="button" className="director-text-link" onClick={()=>setFilter('all')}>View the full day</button>}>
            Check the full schedule for the next period.
          </EmptyState>
          : <EmptyState icon={CircleCheck} title="No attendance follow-ups">Teachers have submitted attendance for all classes that have ended.</EmptyState>}
        {shownPeriods.length>periodLimit && <button className="director-button" type="button" onClick={()=>setPeriodLimit(limit=>limit+periodsPageSize)}>Show more periods</button>}
      </Card>
      {holidays.length>0 && <Card title="Upcoming holidays"><ul className="director-holidays">
        {holidays.map(item=><li key={item.id}><time dateTime={item.date}>{dateLabel(item.date)}</time>{item.name}</li>)}
      </ul></Card>}
    </>}

    {section==='attendance-by-campus' && <>
      <SummaryStrip label="Attendance today" entries={[
        {label:'Students enrolled',icon:'people',value:view.students,note:hasAttendance?'Attendance taken for '+recorded:'Awaiting attendance'},
        {label:'At school',icon:'building',value:hasAttendance?onSite:'—',note:hasAttendance?'Present or late':'No attendance yet'},
        {label:'Absent',value:hasAttendance?view.attendance.absent:'—',note:hasAttendance?'Excludes excused absences':'No attendance yet'},
        {label:'Excused',icon:'file',value:hasAttendance?view.attendance.excused:'—',note:hasAttendance?'Excused absences':'No attendance yet'},
      ]}/>
      <Card title="Attendance totals" action={<small>{view.students} students enrolled</small>}>
        <CampusAttendance day={day} campusId={campusId} periodHref={id=>href('classes-today',id?{campus:id}:{})}/>

      </Card>
    </>}

    {section==='teacher-activity' && <>
      <SummaryStrip label="Activity totals" entries={counts.map(({label,value},index)=>({
        label, value:value??'—',icon:['send','calendar','book','file'][index],
        note:value===null?'No records today':undefined,
      }))}/>
      {workspaceId && <DirectorSyllabusCoverage workspaceId={workspaceId} campusId={campusId}/>}
      <Card title="Activity by teacher" action={view.teachers.length>0 && <label className="director-filter">Teacher
        <select value={teacherId} onChange={event=>{setTeacher(event.target.value);setTeacherLimit(10)}}>
          <option value="">All teachers</option>
          {view.teachers.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>}>
        {!shownTeachers.length && <EmptyState icon={Activity} title="No teacher activity recorded yet">Teachers appear here when they have a class, homework or marks to enter.</EmptyState>}
        {shownTeachers.slice(0,teacherLimit).map(item=><details className="director-teacher" key={item.id+':'+teacherId} open={teacherId?true:undefined}>
          <summary><ChevronRight size={16} aria-hidden="true"/><strong>{item.name}</strong>
            <span className="director-task-count">{item.periods?'Attendance submitted for '+item.finalized+' of '+item.periods+(item.periods===1?' class':' classes'):'No classes today'}</span></summary>
          <ActivityCounts counts={[
            {label:'Attendance submitted on time',value:item.onTime},
            {label:'Periods covered',value:item.cover},
            {label:'Homework published',value:item.homework},
            {label:'Homework grades saved',value:item.graded},
            {label:'Assessments open for marks',value:item.marksOpen},
            {label:'Marks sheets submitted',value:item.marksSubmitted},
          ]}/>
        </details>)}
        {shownTeachers.length>teacherLimit && <button className="director-button" type="button" onClick={()=>setTeacherLimit(limit=>limit+10)}>Show more teachers</button>}
        <ViewLink href={href('assigned-work')}>View assigned work</ViewLink>
      </Card>
    </>}

    {absences && <Modal title={'Absent students · '+className(absences.period.classId)} eyebrow="" closeOnBackdrop={!absences.loading}
      onClose={()=>{if (!absences.loading) setAbsences(undefined)}}>
      <div className="modal-body">
        <p>{absences.period.subject} · {date} · <SchoolHours from={absences.period.startsAt} to={absences.period.endsAt}/></p>
        {absences.loading && <AppLoading label="Loading recorded absences…"/>}
        {absences.error && <p role="alert" className="error">{absences.error} <button type="button" className="text-button" onClick={()=>void loadAbsences(absences.period)}>Retry</button></p>}
        {absences.result && (absences.result.students.length ? <ul className="director-absence-list">
          {absences.result.students.map(item=><li key={item.id}><strong>{item.name}</strong><small>{item.admissionNo}</small></li>)}
        </ul> : <p>No recorded absences match the current class roster.</p>)}
        <div className="form-actions"><button type="button" className="button" disabled={absences.loading} onClick={()=>setAbsences(undefined)}>Done</button></div>
      </div>
    </Modal>}
  </>;
}

function TimetableEmpty({workspaceId,holiday}:{workspaceId?:string;holiday?:string}) {
  const access = useAcademicResource<{roles:string[]}>(holiday||!workspaceId?undefined:'/api/account/roles?'+new URLSearchParams({workspaceId}));
  const canManage = access.data?.roles.includes(schoolAdminRole);
  return <EmptyState icon={CalendarOff} title={holiday?'No classes scheduled':'No timetable published for today'} action={
    !holiday&&canManage?<ViewLink href="/workspace/timetable">Open school timetable</ViewLink>:undefined}>
    {holiday?`${holiday} is on the school calendar.`:canManage?'Open the school timetable to schedule periods.':'Ask School Admin to check today’s schedule if classes are expected.'}
  </EmptyState>;
}

function SchoolIllustration() {
  return <svg className="day-school" viewBox="0 0 180 110" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round">
    <path fill="currentColor" opacity=".08" stroke="none" d="M6 98C15 68 29 84 43 50S91 11 118 26s23 39 53 72Z"/>
    <circle cx="137" cy="27" r="12" fill="#ffbd54" stroke="none" opacity=".63"/>
    <path d="M27 29q4-2 7 3 1-6 7-6m7-9q4 0 5 3 2-4 5-3M7 99h166M34 105h27m65 0h15"/>
    <path d="M37 98V56h106v42M34 56l7-10h98l7 10Z" fill="var(--app-active)"/>
    <path d="M67 99V45l23-15 23 15v54Z" fill="var(--app-surface)"/>
    <path d="M63 47l27-18 27 18M90 29V6m0 1q6-4 15 0v10q-9-4-15 0" fill="var(--app-active)"/>
    <circle cx="90" cy="51" r="8"/><path d="M90 46v5l4 2M80 98V79a10 10 0 0 1 20 0v19M90 70v28M67 64h46"/>
    {[44,55,119,130].map(x=><path key={x} d={`M${x} 64h6v10h-6zm0 16h6v10h-6z`} fill="currentColor" fillOpacity=".18"/>)}
    {[22,158].map(x=><g key={x} transform={`translate(${x} 0)`}>
      <path d="M0 89Q-16 89-9 68Q0 40 9 68Q16 89 0 89Z" fill="var(--app-active)"/><path d="M0 98V74m0 9 5-5"/>
    </g>)}
  </svg>;
}

function CampusOverview({day,campusId}:{day:DirectorDay;campusId:string}) {
  const campuses=day.campuses.filter(campus=>!campusId||campus.id===campusId);
  return <ul className="day-campuses">
    {(campuses.length?campuses:[{id:'',name:'School total'}]).map(campus=>{
      const {students,attendance}=directorCampusAttendance(day,campus.id);
      const recorded=recordedCount(attendance);
      return <li key={campus.id}>
        <div className="day-campus-title">
          <Building2 size={17} aria-hidden="true"/><strong>{campus.name}</strong>
          <small>{recorded} of {students.toLocaleString('en-IN')} students marked</small>
        </div>
        {recorded>0 ? <>
          <div className="director-stacked" aria-hidden="true">
            {attendanceCategories.map(key=>attendance[key]>0 && <span key={key} data-category={key} style={{flexGrow:attendance[key]}}/>)}
          </div>
          <dl>{attendanceCategories.map(key=><div key={key}>
            <dt data-category={key}>{key}</dt><dd>{attendance[key]}</dd>
          </div>)}</dl>
        </>:<p>No attendance recorded yet. Totals appear when teachers submit attendance.</p>}
      </li>;
    })}
  </ul>;
}

function CampusAttendance({day,campusId,periodHref}:{day:DirectorDay;campusId:string;periodHref?:(campusId:string)=>string}) {
  const campuses = day.campuses.filter(item=>!campusId||item.id===campusId);
  const rows = campuses.length?campuses:[{id:'',name:'School total'}];
  return <div className="director-attendance">
    <DataTable label="Student attendance by campus" headers={['Campus','Present','Late','Absent','Excused','Attendance recorded']}>
      {rows.map(campus=>{
        const {attendance,students} = directorCampusAttendance(day,campus.id);
        const hasData = day.attendance.some(row=>!campus.id||day.classes[row.classId]?.campusId===campus.id);
        const recorded = recordedCount(attendance);
        const distribution = recorded>0 ? <><strong>{recorded} of {students} students</strong><div className="director-stacked" aria-hidden="true">
          {attendanceCategories.map(key=>attendance[key]>0 && <span key={key} data-category={key} style={{flexGrow:attendance[key]}}/>)}
        </div></> : <small>No attendance submitted</small>;
        return <tr key={campus.id}>
            <th scope="row"><span>{campus.name}</span><small>{students} enrolled</small>
              {periodHref && <div className="director-campus-periods">
                <ViewLink href={periodHref(campus.id)}>View periods</ViewLink>
              </div>}
            </th>
            {attendanceCategories.map(key=><td key={key}>
              <span className="director-attendance-label" aria-hidden="true" data-category={key}>{key}</span>
              {hasData?attendance[key]:'—'}
            </td>)}
            <td className="director-distribution">{distribution}</td>
          </tr>;
      })}
    </DataTable>
    <p className="director-table-note">
      {day.attendance.some(row=>!campusId||day.classes[row.classId]?.campusId===campusId)
        ? 'Each student counts once, using their latest submitted attendance today. The bar shows present, late, absent and excused in that order.'
        : 'A dash means attendance has not been submitted. Counts appear when teachers submit attendance.'}
    </p>
  </div>;
}

function ActivityCounts({counts}:{counts:{label:string;value:number|null}[]}) {
  return <>
    <dl className="director-activity-counts">{counts.map(item=><div key={item.label}><dt>{item.label}</dt><dd>{item.value??'—'}</dd></div>)}</dl>
    {counts.some(item=>item.value===null) && <p className="director-table-note">A dash means there are no records for that activity today.</p>}
  </>;
}
