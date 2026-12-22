'use client';

import Link from 'next/link';
import {useCallback,useEffect,useRef,useState,type FormEvent,type MouseEvent,type ReactNode} from 'react';
import type {SampleRegisters} from './sample-registers';
import {DashIcon as Icon} from '@/shared/ui/dashboard-icons';
import {WorkspaceActivityPopup} from '@/features/people/components/workspace-activity-popup';
import {useActivityUnread} from '@/features/people/hooks/use-activity-unread';
import {AccountProfile} from '@/features/account/components/account-profile';
import {AcademicsScreen} from '@/features/school-setup/components/academic-year';
import {AcademicGroups} from '@/features/school-setup/components/academic-groups';
import {BoardProfiles} from '@/features/school-setup/components/board-profiles';
import {TeacherAllocations} from '@/features/school-setup/components/teacher-allocations';
import {AcademicPublications} from '@/features/school-setup/components/academic-publications';
import {FamilyDayDate,FamilyDayOverview,FamilyStudentDetails} from '@/features/family-portal/components/family-portal';
import {FamilyPortalFrame} from '@/features/family-portal/components/family-portal-frame';
import {FamilySchoolNotices} from '@/features/family-portal/components/family-school-notices';
import {SchoolCalendar} from '@/features/academics/components/school-calendar';
import {OwnerEmailStatus,SchoolOverview,SchoolOverviewTabs} from '@/features/school-setup/components/school-overview';
import {SetupContext,useSetup} from '@/features/school-setup/components/setup-context';
import {BrandingScreen,SchoolScreen} from '@/features/school-setup/components/setup-forms';
import {PeopleScreen} from '@/features/school-setup/components/setup-people';
import {StudentLeaveRequests} from '@/features/academics/components/student-leave-requests';
import {StudentWellbeingCheckIn} from '@/features/family-portal/components/student-wellbeing-check-in';
import {AlumniConsent} from '@/features/alumni/components/alumni-consent';
import {TeacherProvider,useTeacher} from '@/features/teacher/components/teacher-context';
import {TeacherScreen} from '@/features/teacher/components/teacher-screen';
import {TeacherShell} from '@/features/teacher/components/teacher-shell';
import {ClassOverview} from '@/features/teacher/components/connected-my-class';
import {AttendanceView} from '@/features/teacher/components/connected-attendance';
import {ConnectedAcademicTimetable} from '@/features/teacher/components/connected-academic-timetable';
import {ConnectedTeacherDay} from '@/features/teacher/components/connected-teacher-screen';
import {TeacherHeading} from '@/features/teacher/components/teacher-ui';
import {SearchTrigger} from '@/shared/ui/gooey-search';
import {DashboardHeading} from '@/shared/ui/dashboard-heading';
import {ApplicationShell,WorkspaceHeader} from '@/shared/ui/application-shell';
import {EntryScene,EntrySegmented,EntryWindow,useHydrated} from '@/shared/ui/mac-entry';
import {Field,Modal} from '@/shared/ui/primitives';
import {AppToast} from '@/shared/ui/workspace-data';
import {WorkspaceCampuses} from '@/features/school-setup/components/workspace-campuses';
import {WorkspaceDepartments} from '@/features/school-setup/components/workspace-departments';
import {WorkspaceInvite} from '@/features/people/components/workspace-invite';
import {WorkspaceTimetable} from '@/features/academics/components/workspace-timetable';
import {connectedTeacherPages,teacherPreviewTasks,type ClassId} from '@/features/teacher/lib/model';
import {workspaceAcademicPages,workspaceHref,workspacePages} from '@/features/school-setup/lib/workspace';
import {previewHref} from './model';
import {usePreviewHash} from './preview-navigation';
import {createSampleSchool,sampleCampuses,sampleClasses,sampleDate,sampleFamilyDay,samplePeriods,sampleSchool,sampleStaff,sampleStudents,sampleWorkspace} from './sample-school';
import '@/app/teacher/teacher.css';
import '@/app/workspace/workspace.css';
import '@/app/workspace/workspace-theme.css';

type PreviewProps = {actions:ReactNode};

export function SampleSetupProvider({children,sample}:{children:ReactNode;sample?:SampleRegisters}) {
  const [state,setState]=useState(createSampleSchool);
  const [toast,notify]=useState('');
  // Keep Classes & rosters, school summaries and the allocation register in sync in this preview only.
  useEffect(()=>{
    if(!sample?.syncTeacherAllocations(state))return;
    const classes=sample.allocationClasses();
    setState(current=>current===state?{...current,classes}:current);
  },[sample,state]);
  const refreshWorkspace=useCallback(()=>{
    if(!sample)return;
    const classes=sample.allocationClasses();
    const calendar=sample.publishedCalendar();
    setState(current=>({...current,classes,academic:{...current.academic,...calendar}}));
  },[sample]);
  return <SetupContext.Provider value={{
    state,ready:true,storageError:false,workspaceId:sampleWorkspace,toast,notify,refreshWorkspace,
    update:(change,message)=>{
      const activity={id:crypto.randomUUID(),text:message,recordedAt:new Date().toISOString()};
      setState(current=>({...change(current),activity:[activity,...current.activity].slice(0,20)}));
      notify(message);
    },
    reset:()=>setState(createSampleSchool()),
  }}><OwnerEmailStatus.Provider value={true}>{children}</OwnerEmailStatus.Provider></SetupContext.Provider>;
}

export function FamilyPreview({student,actions}:PreviewProps&{student:boolean}) {
  const [id,setId]=useState(sampleStudents[0].id);
  const child=sampleStudents.find(record=>record.id===id)??sampleStudents[0];
  const day=sampleFamilyDay(id);
  const group=sampleClasses.find(item=>item.id===child.classId);
  const campus=sampleCampuses.find(item=>item.id===group?.campusId);
  const role=student?'student':'guardian';
  const account=student?{name:child.name,email:'aarav@greenfield.example'}:{name:'Aditi Mehta',email:'aditi@greenfield.example'};
  const targets=['family-overview','family-attendance','family-timetable','family-homework','family-notices','school-calendar',student?'family-wellbeing':'family-leave'];
  if(student)targets.push('family-alumni');
  return <FamilyPortalFrame school={sampleSchool} student={child.name} role={role} account={account} graduate={student} preview={{targets,actions}}>
    <div className="family-heading">
      <DashboardHeading role={role}><h1>{student?'My school day':'Parent home'}</h1><FamilyStudentDetails name={child.name} className={group?.name||child.grade} campus={campus?.name||""} school={sampleSchool}/></DashboardHeading>
      {!student&&<label className="family-switch">Switch student<select value={id} onChange={event=>setId(event.target.value)}>
        {sampleStudents.slice(0,2).map(item=><option value={item.id} key={item.id}>{item.name} · {sampleSchool}</option>)}
      </select></label>}
    </div>
    <FamilyDayDate date={day.date}/>
    <FamilyDayOverview day={day} notices={<FamilySchoolNotices key={id} link={id} recent={day.notices}/>}/>
    {student?<StudentWellbeingCheckIn link={id}/>:<StudentLeaveRequests key={id} link={id} child={child.name}/>}
    <SchoolCalendar link={id}/>
    {student&&<AlumniConsent sample/>}
  </FamilyPortalFrame>;
}

export function TeacherPreview({classTeacher,actions}:PreviewProps&{classTeacher:boolean}) {
  return <TeacherProvider sample referenceDate={sampleDate}>
    <TeacherPreviewPages classTeacher={classTeacher} actions={actions}/>
  </TeacherProvider>;
}

function TeacherPreviewPages({classTeacher,actions}:PreviewProps&{classTeacher:boolean}) {
  const {state}=useTeacher();
  const [view,search]=usePreviewHash().replace(/^#sample-/,'').split('?');
  const path=view&&view!=='today'?'/teacher/'+view:'/teacher';
  const screen=connectedTeacherPages.find(page=>page.path===path&&(page.id!=='my-class'||classTeacher))?.id??'today';
  const params=new URLSearchParams(search);
  const selected=params.get('class');
  const initialClass=selected==='6a'||selected==='7b'||selected==='8a'?selected as ClassId:undefined;
  const account={
    school:sampleSchool,workspaceId:sampleWorkspace,department:'Mathematics',academicYear:'2026–27',
    member:sampleStaff[1],campuses:sampleCampuses.map((campus,index)=>({...campus,city:'Bengaluru',code:index?'NORTH':'MAIN'})),
    classes:sampleClasses.map(group=>({...group,room:samplePeriods.find(period=>period.classId===group.id)?.room??'',
      campus:sampleCampuses.find(campus=>campus.id===group.campusId)?.name??'',
      role:classTeacher&&group.id==='6a'?'Class teacher' as const:'Subject teacher' as const,subjects:['Mathematics'],
      students:sampleStudents.filter(student=>student.classId===group.id)})),
    tasks:teacherPreviewTasks(state).map(task=>({
      id:task.id,memberId:'teacher',memberName:'Maya Rao',title:task.title,description:task.detail,
      dueDate:task.dueDate,createdAt:sampleDate+'T04:00:00Z',
      status:state.completedTasks.includes(task.id)?'Completed' as const:'Assigned' as const,
      completedAt:undefined,lastSubmittedAt:undefined,submissions:[],
    })),
  };
  const heading=(title:string)=><TeacherHeading title={title} description={sampleSchool+' · Mathematics'}/>;
  return <TeacherShell preview={{path:screen==='today'?'/teacher':path,classTeacher,actions}}>
      {screen==='today'?<ConnectedTeacherDay account={account}/>:screen==='my-class'?<>
        {heading('My Class')}
        <StudentLeaveRequests workspaceId={sampleWorkspace} classId="6a"/>
        <div className="my-class"><ClassOverview workspaceId={sampleWorkspace} assignment={{id:'6a',name:'Grade 6 A',campus:'Main campus'}}/></div>
      </>:screen==='attendance'?<>{heading('Attendance')}<AttendanceView workspaceId={sampleWorkspace} periodId={params.get('period')}/></>:
       screen==='timetable'?<>{heading('Timetable')}<ConnectedAcademicTimetable workspaceId={sampleWorkspace}/></>:
       screen==='school-calendar'?<>{heading('School calendar')}<SchoolCalendar workspaceId={sampleWorkspace}/></>:<TeacherScreen screen={screen} initialClass={initialClass}/>}
    </TeacherShell>;
}

const schoolGroups=[
  ['home','School overview','home',['overview','operations']],
  ['academics','Academics','book',workspaceAcademicPages],
  ['people','People','people',['people']],
  ['departments','Departments','grid',['departments']],
  ['institution','Institution','building',['school','campuses']],
  ['settings','Settings','settings',['branding']],
] as const;
const adminPages = schoolGroups.flatMap(group=>[...group[3]]);

function adminHref(href:string) {
  const location=new URL(href,'https://sample.invalid');
  const page=location.pathname.split('/')[2]||'overview';
  return '#setup-'+ (adminPages.some(id=>id===page)?page:'operations') + location.search;
}

export function SchoolAdminPreview({actions,sample}:PreviewProps&{sample:SampleRegisters}) {
  return <SampleSetupProvider sample={sample}><SampleAdminWorkspace actions={actions} sample={sample}/></SampleSetupProvider>;
}

function SampleAdminWorkspace({actions,sample}:PreviewProps&{sample:SampleRegisters}) {
  const {state,refreshWorkspace}=useSetup();
  useEffect(()=>sample.syncAcademic(state.academic),[sample,state.academic]);
  const bell=useRef<HTMLButtonElement>(null);
  const {hasUnread,seenIds,markSeen}=useActivityUnread('preview:'+sampleWorkspace+':admin',state.activity);
  const [page,query]=usePreviewHash().replace(/^#setup-/,'').split('?');
  const [dialog,setDialog]=useState<'account'|'invite'|'search'|'activity'>();
  const [term,setTerm]=useState('');
  const active=workspacePages.find(item=>item.id===page&&adminPages.includes(item.id as typeof adminPages[number]))??workspacePages[0];
  const overview=active.id==='overview'||active.id==='operations';
  const administration=active.id==='operations';
  const sections=schoolGroups.map(([id,label,icon,pages])=>({id,label,icon,links:pages.map(id=>{
    const item=workspacePages.find(candidate=>candidate.id===id)!;
    const href=adminHref(workspaceHref(id));
    return {...item,href,onSelect:()=>{location.hash=href}};
  })}));
  const results=sections.flatMap(section=>section.links).filter(item=>item.label.toLowerCase().includes(term.trim().toLowerCase()));

  function followPreviewLink(event:MouseEvent<HTMLDivElement>) {
    if (event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey) return;
    const link=(event.target as HTMLElement).closest<HTMLAnchorElement>('a[href^="#setup-"]');
    if (!link) return;
    event.preventDefault();
    location.hash=link.hash;
  }

  return <div onClickCapture={followPreviewLink}>
    <ApplicationShell className="owner-workspace sample-school-admin" label="School Admin workspace" institution={sampleSchool} session={state.academic.name}
      activeId={active.id} sections={sections} brandHref="/platform/try-now" status="Sample data" hideBreadcrumb={overview}
      search={<SearchTrigger commandKey aria-label="Search school workspace" aria-haspopup="dialog" aria-expanded={dialog==='search'} onClick={()=>{setTerm('');setDialog('search')}}>Search school workspace</SearchTrigger>}
      actions={<>
        <button className="app-icon-button" data-id="activity" type="button" title="Notifications" ref={bell}
          aria-label="Workspace activity" aria-haspopup="dialog" aria-expanded={dialog==='activity'}
          onClick={()=>setDialog('activity')}><Icon name="bell" size={18}/>{hasUnread&&<i/>}</button>
        <button className="app-icon-button app-avatar" title="Account" aria-label="Your account" type="button" onClick={()=>setDialog('account')}>RS</button>
      </>}
      overlays={<>
        {dialog==='activity'&&seenIds&&<WorkspaceActivityPopup activity={state.activity} timezone={state.school.timezone}
          seenIds={seenIds} markSeen={markSeen} anchor={bell} onClose={()=>setDialog(undefined)}/>}
        {dialog==='account'&&<Modal title="My profile" eyebrow="" className="account-profile-dialog" mobileSheet onClose={()=>setDialog(undefined)}>
          <AccountProfile name="Riya Shah" role="School Admin" school={sampleSchool} readOnly sessionActions={actions}/>
        </Modal>}
        {dialog==='search'&&<Modal title="Search school workspace" eyebrow="" onClose={()=>setDialog(undefined)}><div className="modal-body">
          <Field label="Find a page"><input autoFocus type="search" value={term} onChange={event=>setTerm(event.target.value)}/></Field>
          <nav className="app-switcher-links">{results.map(item=><a href={item.href} key={item.id} onClick={()=>setDialog(undefined)}>{item.label}</a>)}</nav>
          {!results.length&&<p role="status">No matching pages.</p>}
        </div></Modal>}
        {dialog==='invite'&&<WorkspaceInvite onClose={()=>setDialog(undefined)}/>}
      </>}>
      {active.id!=='people'&&<WorkspaceHeader page role={overview?'School Admin':undefined} title={overview?(administration?'School administration':'Setup and access'):active.label}
        description={overview?'Manage school structure, accounts and assignments.':active.description}
        actions={overview&&<button type="button" className="button primary" onClick={()=>setDialog('invite')}>Invite staff</button>}/>}
      {overview&&<><SchoolOverviewTabs current={administration?1:0} hrefFor={adminHref}/><SchoolOverview key={active.id} administration={administration} hrefFor={adminHref}/></>}
      {active.id==='people'&&<PeopleScreen key={query} initialView={new URLSearchParams(query).get('view')??undefined}/>}
      {active.id==='school'&&<SchoolScreen/>}
      {active.id==='academics'&&<AcademicsScreen checkSampleGroups={sample.academicConflict}/>}
      {active.id==='board-profiles'&&<BoardProfiles workspaceId={sampleWorkspace} access="owner" schoolBoard={state.school.board} timezone={state.school.timezone}/>}
      {active.id==='teacher-allocations'&&refreshWorkspace&&<TeacherAllocations workspaceId={sampleWorkspace} state={state} onRefresh={refreshWorkspace}/>}
      {active.id==='academic-publications'&&<div id="academic-publications"><AcademicPublications workspaceId={sampleWorkspace} access="owner" onRefresh={refreshWorkspace}/></div>}
      {active.id==='academic-groups'&&<AcademicGroups workspaceId={sampleWorkspace} access="owner"/>}
      {active.id==='campuses'&&<WorkspaceCampuses/>}
      {active.id==='departments'&&<WorkspaceDepartments/>}
      {active.id==='branding'&&<BrandingScreen/>}
      {active.id==='timetable'&&<WorkspaceTimetable/>}
      <SetupToast/>
    </ApplicationShell>
  </div>;
}

function SetupToast() {
  const {toast,notify}=useSetup();
  return <AppToast message={toast} onDone={()=>notify('')}/>;
}

const entryRoutes=[
  {href:'#register',label:'Register a school'},
  {href:'#join',label:'Join a school'},
  {href:'#recover',label:'Recover account'},
];

export function AccessPreview({actions}:PreviewProps) {
  const hash=usePreviewHash();
  const view=entryRoutes.find(route=>route.href===hash)??entryRoutes[0];
  const hydrated=useHydrated();
  return <EntryScene menuEnd={actions}>
    <main className="mac-entry-stage role-preview-stage">
      <EntryWindow title={view.label} size="md" symbol={view.href==='#register'?'school':view.href==='#join'?'join':'key'}>
        <EntrySegmented items={entryRoutes} label="Account access" current={view.href}/>
        <div className="role-preview-entry"><SampleEntryForm key={view.href} view={view.href} ready={hydrated}/></div>
      </EntryWindow>
    </main>
  </EntryScene>;
}

function SampleEntryForm({view,ready}:{view:string;ready:boolean}) {
  const [step,setStep]=useState<'details'|'verify'|'review'>('details');
  const [school,setSchool]=useState(sampleSchool);
  const [email,setEmail]=useState('owner@greenfield.example');
  const join=view==='#join';
  const recover=view==='#recover';
  function next(event:FormEvent) {
    event.preventDefault();
    setStep(step==='details'?'verify':'review');
  }
  return <form className="modal-body" onSubmit={next}>
    <h1>{step==='verify'?'Check your email':step==='review'?recover?'Account recovery confirmed':'Your sample workspace is ready':join?'Use a school invite':recover?'Recover your account':'Set up your school'}</h1>
    <p>{step==='verify'?'Enter 123456 to verify '+email+'. This preview does not send email.':step==='review'?'This is a practice account. No school records were changed.':'Use the sample details to try this step. No email will be sent.'}</p>
    {step==='details'&&<>
      {!join&&!recover&&<Field label="School name"><input required value={school} onChange={event=>setSchool(event.target.value)}/></Field>}
      <Field label="Email address"><input type="email" required value={email} onChange={event=>setEmail(event.target.value)}/></Field>
      {join&&<Field label="School invite code"><input required defaultValue="12345678901234567890" inputMode="numeric" pattern="[0-9]{20}"/></Field>}
    </>}
    {step==='verify'&&<Field label="Verification code"><input required inputMode="numeric" pattern="123456" maxLength={6} autoComplete="off" title="Enter 123456"/></Field>}
    {step!=='review'?<button type="submit" className="button primary" disabled={!ready}>{step==='verify'?'Verify sample email':'Continue'}</button>:
      <Link className="button primary" href={previewHref(join?'subject-teacher':'school-admin')}>Open sample workspace</Link>}
    {step!=='details'&&<button className="button" type="button" onClick={()=>setStep('details')}>Start over</button>}
  </form>;
}
