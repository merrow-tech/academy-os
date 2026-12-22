'use client';

import {useState,useSyncExternalStore,type ComponentType,type ReactNode} from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import {ApprovalsInbox} from '@/features/communications/components/approvals-inbox';
import {CounsellingDashboard} from '@/features/counselling/components/counselling-dashboard';
import {CounsellingLeadershipTrends} from '@/features/counselling/components/counselling-leadership-trends';
import {DepartmentNoticeInbox} from '@/features/communications/components/department-notice-inbox';
import {ExamDatesheets} from '@/features/exams/components/exam-datesheets';
import {FinanceLedger} from '@/features/finance/components/fee-ledger';
import {ProductPreview} from '@/features/site/components/landing/product-preview';
import {LibraryCirculation} from '@/features/library/components/library-circulation';
import {OfficeVisitorLog} from '@/features/front-office/components/office-visitor-log';
import {PerformingArtsRehearsals} from '@/features/arts/components/performing-arts-rehearsals';
import {SchoolCalendar} from '@/features/academics/components/school-calendar';
import {AcademicPublications} from '@/features/school-setup/components/academic-publications';
import {SchoolIt} from '@/features/it/components/school-it';
import {ScienceLabs} from '@/features/labs/components/science-labs';
import {SportsBoard} from '@/features/sports/components/sports-pe';
import {StaffWorkspaceFrame} from '@/features/staff-shell/components/staff-workspace-frame';
import {TransportIncidentInbox} from '@/features/transport/components/transport-incidents';
import {TransportRegister} from '@/features/transport/components/transport-register';
import {WorkspaceTimetable} from '@/features/academics/components/workspace-timetable';
import {AcademicGroups} from '@/features/school-setup/components/academic-groups';
import {SampleAcademicContext,type SampleAcademicSource} from '@/shared/hooks/use-academic-resource';
import {AssignedWork} from '../assigned-work';
import {addDays} from '@/features/teacher/lib/model';
import {AppSection} from '@/shared/ui/workspace-data';
import {type DashboardScreen,previewHref} from './model';
import {PreviewRolePicker} from './preview-navigation';
import {createSampleAcademicSource,type SampleRegisters} from './sample-registers';
import {SchoolTimeProvider} from '@/shared/ui/school-timestamp';
import {StudentRollover} from '@/features/people/components/student-rollover';
import {StudentCorrections} from '@/features/people/components/student-corrections';
import {studentRegisterPath} from '@/features/people/lib/student-register';
import type {CorrectionAction,CorrectionRequest,StudentIdentity} from '@/features/people/lib/student-corrections';
import {sampleRegister} from '@/features/people/lib/student-rollover';
import {createSampleSchool,sampleCampuses,sampleClasses,sampleStudents,sampleSchool,sampleWorkspace,sampleZone,sampleDate} from './sample-school';
import {AccessPreview,FamilyPreview,SampleSetupProvider,SchoolAdminPreview,TeacherPreview} from './special-previews';
import {WorkspaceSummary} from './workspace-summary';
import {departmentHeadings,readableNote} from '../../lib/department-metrics';
import '@/app/staff/staff.css';
import '@/app/staff/department.css';
import './role-dashboard.css';

const AdmissionsBoard=dynamic(()=>import('@/features/admissions/components/admissions-board').then(module=>module.AdmissionsBoard));
const AdmissionsOverview=dynamic(()=>import('@/features/admissions/components/admissions-board').then(module=>module.AdmissionsOverview));
const DirectorFacilities=dynamic(()=>import('@/features/facilities/components/facilities').then(module=>module.DirectorFacilities));
const FacilitiesOrders=dynamic(()=>import('@/features/facilities/components/facilities').then(module=>module.FacilitiesOrders));
const MedicalRoom=dynamic(()=>import('@/features/medical/components/medical-room').then(module=>module.MedicalRoom));
const MedicalRoomSummary=dynamic(()=>import('@/features/medical/components/medical-room').then(module=>module.MedicalRoomSummary));
const HrRegister=dynamic(()=>import('@/features/hr/components/staff-hr').then(module=>module.HrRegister));
const StaffLeave=dynamic(()=>import('@/features/hr/components/staff-hr').then(module=>module.StaffLeave));

type Register = {id:string;label:string;icon:string;Panel:ComponentType<{workspaceId:string}>};
type StaffPreview = {role:string;title?:string;description:string;registers:Register[];overviewInRegister?:boolean;leadership?:boolean};

const register = (id:string,label:string,icon:string,Panel:Register['Panel']):Register => ({id,label,icon,Panel});
const workspaceTimetable=register('staff-timetable','School timetable','calendar',()=> <div id="staff-timetable">
  <AppSection title="School timetable" variant="plain"><SampleSetupProvider><WorkspaceTimetable/></SampleSetupProvider></AppSection>
</div>);
const approvals=register('approvals-inbox','Approvals inbox','check',({workspaceId})=><ApprovalsInbox workspaceId={workspaceId} view="principal"/>);
const admissions=register('staff-admissions','Admissions','addperson',AdmissionsBoard);
// Use the same request and review screens without exposing the live register in a public preview.
function createCorrectionPreview():SampleAcademicSource {
  let students:StudentIdentity[]=sampleStudents.map(({id,name,grade,classId,admissionNo},i)=>{
    const group=sampleClasses.find(c=>c.id===classId)!;
    const campus=sampleCampuses.find(c=>c.id===group.campusId)!;
    return {id,name,grade,admissionNo,className:group.name,campusId:campus.id,campus:campus.name,
      srNumber:'SR-10'+(i+1),birthDate:['2015-08-12','2014-03-01','2013-11-14'][i]};
  });
  const [aarav,anika,diya]=students;
  const duplicate={...diya,id:'s4',admissionNo:'GF-004',srNumber:null};
  students.push(duplicate,{...anika,id:'s5',admissionNo:'GF-005',srNumber:null});
  const pending={status:'pending',requestedBy:'Riya Shah',requestedAt:sampleDate+'T04:00:00Z',
    canReview:true,reviewedBy:null,reviewedAt:null,comment:null} as const;
  let requests:CorrectionRequest[]=[
    {...pending,id:'r1',kind:'correct',before:aarav,after:{...aarav,birthDate:'2015-08-21'},duplicate:null,
      reason:'The birth certificate confirms 21 August. The day was transposed at enrolment.'},
    {...pending,id:'r2',kind:'merge',before:diya,after:diya,duplicate,requestedBy:'Maya Rao',
      linked:{documents:2,identifiers:1,siblings:0},
      reason:'The same admission was entered twice. The family account is linked to GF-003.'},
  ];
  let revision=1;
  const listeners=new Set<()=>void>();
  return {
    subscribe:listener=>{listeners.add(listener);return ()=>listeners.delete(listener)},
    version:()=>revision,
    read<T>(url:string) {
      const {pathname,searchParams:params}=new URL(url,'https://preview.example');
      if(pathname===studentRegisterPath) {
        const q=params.get('q')?.toLowerCase()??'';
        const matches=students.filter(s=>s.id!==params.get('excludeStudent')&&(!params.has('campus')||s.campusId===params.get('campus'))&&
          [s.name,s.admissionNo,s.srNumber].some(v=>v?.toLowerCase().includes(q)));
        return {students:matches,campuses:sampleCampuses,hasMore:false} as T;
      }
      const id=params.get('studentId');
      return {revision,timezone:sampleZone,student:students.find(s=>s.id===id)??null,
        requests:requests.filter(r=>!id||r.before.id===id||r.duplicate?.id===id)} as T;
    },
    async request<T>(_url:string,options?:RequestInit) {
      const action:CorrectionAction=JSON.parse(String(options?.body));
      const now=new Date().toISOString();
      if('requestId' in action) {
        const item=requests.find(r=>r.id===action.requestId&&r.canReview&&r.status==='pending');
        if(!item)throw new Error('This request needs another reviewer.');
        if(action.action==='approve')students=students.filter(s=>s.id!==item.duplicate?.id).map(s=>s.id===item.before.id?item.after:s);
        requests=[{...item,status:action.action==='approve'?'approved':'declined',canReview:false,reviewedBy:'You',
          reviewedAt:now,comment:action.comment},...requests.filter(r=>r!==item)];
      } else {
        const before=students.find(s=>s.id===action.studentId)!;
        const duplicate=action.action==='merge'?students.find(s=>s.id===action.duplicateId)??null:null;
        const after=action.action==='correct'?{...before,name:action.name,admissionNo:action.admissionNo,birthDate:action.birthDate}:
          {...before,birthDate:before.birthDate??duplicate?.birthDate??null,srNumber:before.srNumber??duplicate?.srNumber??null};
        if(students.some(s=>s.id!==before.id&&s.admissionNo.toLowerCase()===after.admissionNo.toLowerCase()))
          throw new Error('This admission number is already in use.');
        requests=[{...pending,id:crypto.randomUUID(),kind:action.action,before,after,duplicate,requestedAt:now,
          reason:action.reason,canReview:false,requestedBy:'You'},...requests];
      }
      revision++;
      listeners.forEach(listener=>listener());
      return {requestId:requests[0].id,status:requests[0].status} as T;
    },
  };
}

function RegisterPreview({workspaceId}:{workspaceId:string}) {
  const [source]=useState(createCorrectionPreview);
  return <section id="student-master-register" className="staff-card student-register">
    <h2>Student Master Register</h2>
    <p>Plan the next academic year or review record changes with sample students from both campuses.</p>
    <div className="student-register-actions">
      <StudentRollover workspaceId={workspaceId} access="staff" sample={sampleRegister(createSampleSchool())}/>
      <SampleAcademicContext.Provider value={source}><StudentCorrections workspaceId={workspaceId}/></SampleAcademicContext.Provider>
    </div>
  </section>;
}
const promotion=register('student-master-register','Student Master Register','people',RegisterPreview);
const groups=(access:'office'|'principal')=>register('academic-groups','Groups & houses','people',
  ({workspaceId})=><AcademicGroups workspaceId={workspaceId} access={access}/>);
const visits=register('medical-room-summary','Medical Room activity','shield',({workspaceId})=><MedicalRoomSummary workspaceId={workspaceId} audience="principal"/>);
const counselling=register('counselling-leadership-trends','Counselling trends','chat',({workspaceId})=><CounsellingLeadershipTrends workspaceId={workspaceId} audience="principal"/>);
const exams=register('exam-datesheets','Exam datesheets','calendar',ExamDatesheets);
const calendar=register('school-calendar','School calendar','calendar',SchoolCalendar);
const calendarReview=register('academic-publications','Calendar review','check',({workspaceId})=>
  <div id="academic-publications"><AcademicPublications workspaceId={workspaceId} access="coordinator"/></div>);
const facilities=register('facilities-orders','Maintenance work orders','building',({workspaceId})=><FacilitiesOrders workspaceId={workspaceId} view="facilities"/>);
const departmentNotices=register('department-notices','Department notices','file',DepartmentNoticeInbox);

const staffPreviews: Record<string,StaffPreview> = {
  principal:{role:'Principal',description:'Review campus approvals, activity and student support.',registers:[approvals,groups('principal'),visits,counselling,
    register('transport-incident-inbox','Transport incidents','shield',({workspaceId})=><TransportIncidentInbox workspaceId={workspaceId} audience="principal"/>),calendar]},
  'school-office':{role:'Front office',description:'Check who is on campus, issue gate passes and record when visitors leave.',registers:[
    register('staff-visitors','Visitor log','people',OfficeVisitorLog),promotion,groups('office'),departmentNotices,calendar]},
  'academic-head':{role:'Academics',description:departmentHeadings.Academics.description,registers:[calendarReview,workspaceTimetable,exams,calendar]},
  'operations-head':{role:'Operations',title:'Campus operations',description:'Review maintenance across campuses and follow up on assigned work.',registers:[
    register('sample-facilities-summary','Facilities activity','building',({workspaceId})=><div id="sample-facilities-summary"><DirectorFacilities workspaceId={workspaceId}/></div>),facilities,calendar]},
  admissions:{role:'Admissions',description:'Follow new enquiries and applications through enrolment.',registers:[admissions,promotion,departmentNotices]},
  timetable:{role:'Academics',title:'School timetable',description:'Schedule periods for classes and their assigned teachers.',registers:[workspaceTimetable,calendar]},
  exams:{role:'Examinations',description:'Schedule and publish exam datesheets for assigned campuses.',registers:[exams,calendar]},
  finance:{role:'Finance',description:'Review student fee statements, receipts and balances.',registers:[register('staff-fees','Fee ledger','coins',FinanceLedger),departmentNotices]},
  hr:{role:'HR',description:'Maintain staff records and track leave requests.',registers:[
    register('hr-register','Staff register','people',HrRegister),
    register('hr-leave','Staff leave','calendar',({workspaceId})=><StaffLeave workspaceId={workspaceId} view="hr_history"/>)]},
  library:{role:'Library',description:'Find titles, track loans and manage copies.',registers:[register('library-circulation','Library circulation','book',LibraryCirculation),departmentNotices]},
  transport:{role:'Transport',description:'Manage the vehicle, driver and route registers at assigned campuses.',registers:[
    register('transport-register','Transport registers','building',TransportRegister),departmentNotices]},
  facilities:{role:'Facilities & Stores',description:'Track and assign maintenance work at your campuses.',registers:[facilities,departmentNotices]},
  communications:{role:'Communications',description:'Read and acknowledge assigned notices and review the school calendar.',registers:[departmentNotices,calendar]},
  laboratories:{role:'Science Labs',description:'Review practical bookings and equipment at assigned campuses.',registers:[register('science-labs','Science labs','flask',ScienceLabs),calendar]},
  arts:{role:'Performing Arts',description:'Manage rehearsal rooms and book time for student groups.',registers:[
    register('performing-arts-rehearsals','Rehearsal schedule','calendar',PerformingArtsRehearsals),calendar]},
  sports:{role:'Sports & Physical Education',description:'Organise campus teams, fixtures and results.',registers:[register('sports-pe','Teams & fixtures','cap',SportsBoard),calendar]},
  counseling:{role:'Counselling',description:'Review today’s sessions and follow-ups for the sample caseload.',overviewInRegister:true,registers:[register('counselling','Counselling','chat',CounsellingDashboard)]},
  medical:{role:'Medical Room',description:'Review infirmary visits and pending parent callbacks.',overviewInRegister:true,registers:[
    register('medical-room','Medical Room','shield',MedicalRoom),
    register('medical-camps','Vaccination & health camps','calendar',()=>null),
    register('medical-medicine-stock','Medicine stock','grid',()=>null)]},
  it:{role:'IT and Systems',description:'Review helpdesk tickets and device status at assigned campuses.',overviewInRegister:true,registers:[
    register('it-register','Helpdesk, devices & licences','settings',SchoolIt),
    register('it-network-backups','Network and backups','shield',()=>null),
    register('it-computer-labs','Computer-lab bookings','calendar',()=>null),
    register('it-password-reset-requests','Password reset requests','shield',()=>null)]},
  board:{role:'Board',title:'Institutional overview',description:'See admissions, medical visits and counselling trends across campuses.',leadership:true,registers:[
    register('sample-admissions-overview','Admissions pipeline','chart',({workspaceId})=><div id="sample-admissions-overview"><AdmissionsOverview workspaceId={workspaceId}/></div>),visits,counselling]},
};

function StaffRolePreview({screen,config,actions,sample}:{screen:DashboardScreen;config:StaffPreview;actions:ReactNode;sample:SampleRegisters}) {
  useSyncExternalStore(sample.subscribe,sample.version,sample.version);
  const [done,setDone]=useState<string[]>([]);
  const tasks=screen.attention.items.map(([title,description],i)=>{
    const completed=done.includes(title);
    return {id:title,title,description,status:completed?'Completed':'Assigned',
      createdAt:addDays(sampleDate,-2)+'T04:00:00Z',dueDate:addDays(sampleDate,i-1),
      completedAt:completed?sampleDate+'T05:00:00Z':undefined,
      control:<label className="preview-task-check">
        <input type="checkbox" checked={completed} aria-label={'Complete '+title}
          onChange={event=>{
            const checked=event.currentTarget.checked;
            setDone(current=>checked?[...current,title]:current.filter(item=>item!==title));
          }}/>
        <span>{completed?'Complete':'Open'}</span>
      </label>};
  });
  const openTasks=tasks.filter(task=>task.status!=='Completed');
  const overdue=openTasks.filter(task=>task.dueDate<sampleDate).length;
  const anchors=config.registers.map(({id,label,icon})=>({id,label,icon,href:'#'+id}));
  const metrics=sample.overview(screen.slug)?.map(stat=>({...stat,
    note:readableNote(stat.note),href:anchors.some(anchor=>anchor.href===stat.href)?stat.href:undefined,
  }));
  const assignedWork=!config.leadership&&!config.overviewInRegister&&screen.attention.items.length>0;
  if(assignedWork) anchors.push({id:'sample-assigned-work',label:'Assigned work',icon:'file',href:'#sample-assigned-work'});
  return <StaffWorkspaceFrame workspaceId={sampleWorkspace} school={sampleSchool} session="2026–27" name={screen.account} role={config.role}
    previewActions={actions} anchors={anchors}>
    {!config.overviewInRegister&&<WorkspaceSummary role={config.role} context={sampleSchool} title={config.title??departmentHeadings[config.role]?.title??config.role+' workspace'} description={config.description}
      action={<a className="button" href={anchors[0].href}>{anchors[0].label}</a>} stats={metrics??(config.leadership?
        [{label:'Campuses',value:2,note:'School-wide reporting'},{label:'Academic year',value:'2026–27',note:'Term 2'}]:
        [{label:'Assigned campuses',value:sampleCampuses.length,note:sampleCampuses.map(campus=>campus.name).join(', ')},
          {label:'Open tasks',value:openTasks.length,note:'Assigned or waiting for review',href:assignedWork?'#sample-assigned-work':undefined},
          {label:'Overdue tasks',value:overdue,note:'Still open after the due date',href:assignedWork?'#sample-assigned-work':undefined,tone:overdue?'warning':'neutral'}])}/>}
    {metrics&&<div className="preview-assignments">
      <span>Assigned to {sampleCampuses.map(campus=>campus.name).join(' and ')}</span>
      {assignedWork?<a href="#sample-assigned-work">{openTasks.length} open {openTasks.length===1?'task':'tasks'}</a>:<span>0 open tasks</span>}
    </div>}
    {config.registers.map(({id,Panel})=><Panel key={id} workspaceId={sampleWorkspace}/>)}
    {assignedWork&&<AssignedWork id="sample-assigned-work" today={sampleDate} tasks={tasks}/>}
    {config.leadership&&<AppSection title="Explore the leadership workspace">
      <Link className="button" href={previewHref('director')}>Open the Director dashboard preview</Link>
    </AppSection>}
  </StaffWorkspaceFrame>;
}

export function RoleDashboard({screen}:{screen:DashboardScreen}) {
  const [sample]=useState(createSampleAcademicSource);
  const actions=<PreviewRolePicker current={screen.slug}/>;
  if (screen.slug==='director') return <main className="role-director-preview"><ProductPreview previewActions={actions} sample={sample}/></main>;
  if (screen.slug==='access') return <AccessPreview actions={actions}/>;
  return <SampleAcademicContext.Provider value={sample}><SchoolTimeProvider timezone={sampleZone}>
    {screen.slug==='school-admin'?<SchoolAdminPreview actions={actions} sample={sample}/>:
      screen.slug==='student'||screen.slug==='guardian'?<FamilyPreview actions={actions} student={screen.slug==='student'}/>:
      screen.slug==='class-teacher'||screen.slug==='subject-teacher'?<TeacherPreview actions={actions} classTeacher={screen.slug==='class-teacher'}/>:
      <StaffRolePreview screen={screen} config={staffPreviews[screen.slug]} actions={actions} sample={sample}/>}
  </SchoolTimeProvider></SampleAcademicContext.Provider>;
}
