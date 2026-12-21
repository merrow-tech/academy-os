import {StorePurchases} from '@/features/facilities/components/store-purchases';
import {StaffLeave} from '@/features/hr/components/staff-hr';
import {StaffPayslips} from '@/features/hr/components/staff-payslips';
import {Recruitment} from '@/features/hr/components/hr-recruitment';
import {DirectorPayrollApprovals} from '@/features/hr/components/hr-payroll-approvals';
import {DirectorStores} from '@/features/facilities/components/facilities-stores';
import {notFound,permanentRedirect} from 'next/navigation';
import {DirectorToday} from '@/features/director/components/director-today';
import {DirectorApprovals} from '@/features/director/components/frame';
import {boardReviewPage,directorPages,legacyDirectorPage} from '@/features/director/components/navigation';
import {PeriodSubstitutions} from '@/features/front-office/components/period-substitutions';
import {DirectorSafetyAudits} from '@/features/facilities/components/facilities-safety';
import {DirectorFacilitiesAssets} from '@/features/facilities/components/facilities-assets';
import {DirectorFacilities} from '@/features/facilities/components/facilities';
import {HousePointsPanel} from '@/features/school-setup/components/house-points';
import {BoardProfiles} from '@/features/school-setup/components/board-profiles';
import {DirectorAwardsTally} from '@/features/sports/components/sports-awards';
import {SportsFitness} from '@/features/sports/components/sports-fitness';
import {SportsBookings} from '@/features/sports/components/sports-bookings';
import {TransportIncidentInbox} from '@/features/transport/components/transport-incidents';
import {MedicalRoomSummary} from '@/features/medical/components/medical-room';
import {CounsellingLeadershipTrends} from '@/features/counselling/components/counselling-leadership-trends';
import {DirectorSportsSummary} from '@/features/sports/components/sports-pe';
import {DirectorMarks} from '@/features/director/components/director-marks';
import {DirectorFamilyNotices} from '@/features/director/components/director-family-notices';
import {DepartmentNoticeInbox} from '@/features/communications/components/department-notice-inbox';
import {SchoolCalendar} from '@/features/academics/components/school-calendar';
import {FamilyNoticeApprovalPanel} from '@/features/communications/components/family-notice-approval-panel';
import {AdmissionsOverview} from '@/features/admissions/components/admissions-board';
import {AdmissionsConversion} from '@/features/admissions/components/admissions-conversion';
import {DirectorFeeOverview} from '@/features/finance/components/fee-ledger';
import {CertificateOverview} from '@/features/front-office/components/certificate-requests';
import {ReportOverview} from '@/features/exams/components/report-cards';
import {Card,EmptyState,PageHeader} from '@/shared/ui/workspace-surface';
import {ArrowDown,ChevronRight,UsersRound} from 'lucide-react';
import type {ReactNode} from 'react';
import {SummaryStrip} from '@/shared/ui/workspace-data';
import {RecordDate,RecordFacts} from '@/shared/ui/record-facts';
import {directorWorkspace} from '../workspace';

type Props = {
  params:Promise<{section:string}>;
  searchParams:Promise<{campus?:string;teacher?:string;view?:string}>;
};

// One sentence under each title saying what the page is for.
const descriptions:Record<string,string> = {
  'school-calendar':'Term dates, holidays, exams and events for every campus.',
  'board-profiles':boardReviewPage.description,
  'marks-windows':'Set deadlines and check how many marks each teacher has entered.',
  'report-cards':'Class reports waiting for your approval, and the ones already published.',
  'assigned-work':'Select a teacher to see their tasks, deadlines and progress.',
  substitutions:'Cover arranged for absent teachers, period by period.',
  'family-notices':'Send notices to families or departments and see who read or acknowledged them.',
  certificates:'Check how many certificate requests still need a decision.',
  'admissions-pipeline':'See how many enquiries led to enrolment and which applications need follow-up.',
  'fee-collection':'Compare collections with unpaid fees across the school.',
  sports:'Teams, bookings, fitness records, awards and house points.',
  facilities:'Maintenance, safety audits, assets and stores across campuses.',
  'transport-incidents':'Incidents reported on school transport and how they were handled.',
  'medical-room':'Medical room visits and follow-ups, without private health details.',
  'counselling-trends':'Anonymous counselling themes across the school, with no student names.',
  'approvals-inbox':'Choose a category to review requests or check previous decisions.',
  'department-notices':'Read notices addressed to your department and confirm you have seen them.',
  'my-leave':'Your leave balance and the requests you have made.',
  'my-payslips':'Your payslips, available once payroll is approved.',
};

export async function generateMetadata({params}:Props) {
  const {section} = await params;
  const page = directorPages.find(item=>item.id===section);
  return {title:page? page.label+' · AcademyOS' : 'Director workspace · AcademyOS'};
}

/** Anchor navigation keeps each register mounted, including any open filters or drafts. */
function DirectorSections({items}:{items:[string,string,ReactNode][]}) {
  return <>
    <nav className="director-jumps" aria-label="On this page">
      {items.map(([id,label])=><a key={id} href={'#jump-'+id}>{label}<ArrowDown size={13} aria-hidden="true"/></a>)}
    </nav>
    {items.map(([id,,panel])=><div key={id} id={'jump-'+id} tabIndex={-1} className="director-group">{panel}</div>)}
  </>;
}

export default async function Page({params,searchParams}:Props) {
  const {section} = await params;
  if (section==='today') permanentRedirect('/director');
  const page = directorPages.find(item=>item.id===section);
  if (!page) {
    const legacy = legacyDirectorPage(section);
    if (legacy) permanentRedirect(legacy.href);
    notFound();
  }
  const {workspaceId,teachers,timezone} = await directorWorkspace();
  const {campus,teacher,view} = await searchParams;
  if (section==='classes-today' || section==='attendance-by-campus' || section==='teacher-activity') {
    return <DirectorToday key={[section,campus,teacher,view].join(':')} workspaceId={workspaceId} section={section} campus={campus} teacher={teacher} filter={view}/>;
  }
  const panels = {
    'approvals-inbox': <DirectorSections items={[
      ['requests','Certificates, reports and offers',<DirectorApprovals workspaceId={workspaceId}/>],
      ['notices','Announcements',<FamilyNoticeApprovalPanel workspaceId={workspaceId} view="director"/>],
      ['leave','Staff leave',<StaffLeave workspaceId={workspaceId} view="director"/>],
      ['recruitment','Recruitment',<Recruitment workspaceId={workspaceId} approvals/>],
      ['payroll','Payroll',<DirectorPayrollApprovals workspaceId={workspaceId}/>],
    ]}/>,
    'my-leave': <StaffLeave workspaceId={workspaceId}/>,
    'my-payslips': <StaffPayslips key={workspaceId} workspaceId={workspaceId} title="Approved payslips"/>,
    'admissions-pipeline': <DirectorSections items={[
      ['conversion','Enquiries to enrolment',<AdmissionsConversion key={workspaceId} workspaceId={workspaceId} audience="director"/>],
      ['pipeline','Applications by stage',<AdmissionsOverview workspaceId={workspaceId}/>],
    ]}/>,
    'fee-collection': <DirectorFeeOverview workspaceId={workspaceId}/>,
    certificates: <CertificateOverview workspaceId={workspaceId}/>,
    'report-cards': <ReportOverview workspaceId={workspaceId}/>,
    substitutions: <PeriodSubstitutions workspaceId={workspaceId} readonly/>,
    'marks-windows': <DirectorMarks workspaceId={workspaceId}/>,
    sports: <DirectorSections items={[
      ['teams','Teams',<DirectorSportsSummary workspaceId={workspaceId}/>],
      ['bookings','Bookings',<SportsBookings workspaceId={workspaceId} readOnly/>],
      ['fitness','Fitness',<SportsFitness workspaceId={workspaceId} readOnly/>],
      ['awards','Awards',<DirectorAwardsTally workspaceId={workspaceId}/>],
      ['houses','House points',<HousePointsPanel workspaceId={workspaceId} view="standings"/>],
    ]}/>,
    facilities: <DirectorSections items={[
      ['maintenance','Maintenance',<DirectorFacilities workspaceId={workspaceId}/>],
      ['audits','Safety audits',<DirectorSafetyAudits workspaceId={workspaceId}/>],
      ['bookings','Bookings',<SportsBookings workspaceId={workspaceId} facilities readOnly/>],
      ['assets','Assets',<DirectorFacilitiesAssets workspaceId={workspaceId}/>],
      ['stores','Stores',<DirectorStores workspaceId={workspaceId}/>],
      ['purchases','Purchases',<StorePurchases workspaceId={workspaceId} view="director"/>],
    ]}/>,
    'transport-incidents': <TransportIncidentInbox workspaceId={workspaceId} audience="director"/>,
    'medical-room': <MedicalRoomSummary workspaceId={workspaceId} audience="director"/>,
    'counselling-trends': <CounsellingLeadershipTrends workspaceId={workspaceId} audience="director"/>,
    'family-notices': <DirectorFamilyNotices workspaceId={workspaceId}/>,
    'department-notices': <DepartmentNoticeInbox key={workspaceId} workspaceId={workspaceId}/>,
    'school-calendar': <SchoolCalendar key={workspaceId} workspaceId={workspaceId} manage/>,
    'board-profiles': <BoardProfiles key={workspaceId} workspaceId={workspaceId} access="director" timezone={timezone}/>,
  };
  return <div className="director-page">
    <PageHeader title={page.label} icon={<page.icon size={24} strokeWidth={1.75}/>} description={descriptions[section]}/>
    {section==='assigned-work' ? <>
      <SummaryStrip label="Teacher workload" entries={[
        {label:'Teachers',icon:'people',value:teachers.length},
        {label:'Assigned tasks',icon:'file',value:teachers.reduce((count,teacher)=>count+teacher.tasks.length,0)},
        {label:'Without tasks',icon:'calendar',value:teachers.filter(teacher=>!teacher.tasks.length).length,note:'Teachers with no assigned work'},
      ]}/>
      <Card title="Assigned work by teacher">
        {!teachers.length && <EmptyState icon={UsersRound} title="No teachers have joined yet">
          Teachers appear here after they accept their school invitations.
        </EmptyState>}
        {teachers.map(teacher=><details key={teacher.id} className="director-teacher">
          <summary>
            <ChevronRight size={16} aria-hidden="true"/>
            <span><strong>{teacher.name}</strong><small>{teacher.department||'No department assigned'} · {teacher.campuses.join(', ')||'No campus assigned'}</small></span>
            <span className="director-task-count">{teacher.tasks.length} {teacher.tasks.length===1?'task':'tasks'}</span>
          </summary>
          {teacher.tasks.length ? <ul>{teacher.tasks.map(task=><li key={task.id}>
            <strong>{task.title}</strong>
            {task.description&&<p>{task.description}</p>}
            <RecordFacts items={[['Status',task.status],['Due date',task.dueDate?<RecordDate key="due" day={task.dueDate}/>:'No due date']]}/>
          </li>)}</ul> : <p>No work assigned to this teacher.</p>}
        </details>)}
      </Card>
    </> : panels[section as keyof typeof panels]}
  </div>;
}
