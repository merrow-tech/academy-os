'use client';

import dynamic from 'next/dynamic';
import { WorkspaceHeader } from '@/shared/ui/application-shell';
import { SchoolOverview, SchoolOverviewPanel } from './school-overview';
import { AcademicYearSkeleton } from './academic-year-skeleton';
import { workspacePages } from '@/features/school-setup/lib/workspace';
import {WorkspaceApprovalRouting} from '@/features/communications/components/workspace-approval-routing';
import {useSetup} from './setup-context';

function SectionLoading() {
  return <div className="workspace-inline-skeleton" role="status">
    <span className="summary-sr-only">Opening section…</span>
    <div aria-hidden="true"/><div aria-hidden="true"/><div aria-hidden="true"/>
  </div>;
}
const loading = SectionLoading;
const SchoolScreen = dynamic(() => import('./setup-forms').then(module => module.SchoolScreen), { loading });
const AcademicsScreen = dynamic(() => import('./academic-year').then(module => module.AcademicsScreen), { loading: AcademicYearSkeleton });
const BrandingScreen = dynamic(() => import('./setup-forms').then(module => module.BrandingScreen), { loading });
const PeopleScreen = dynamic(() => import('./setup-people').then(module => module.PeopleScreen), { loading });
const LifecycleScreen = dynamic(() => import('./setup-launch').then(module => module.LifecycleScreen), { loading });
const WorkspaceDepartments = dynamic(() => import('./workspace-departments').then(module => module.WorkspaceDepartments), { loading });
const WorkspaceCampuses = dynamic(() => import('./workspace-campuses').then(module => module.WorkspaceCampuses), { loading });
const WorkspaceStaffActivity = dynamic(() => import('@/features/people/components/workspace-staff-activity').then(module => module.WorkspaceStaffActivity), { loading });
const HousePointsPanel = dynamic(() => import('./house-points').then(module => module.HousePointsPanel), { loading });
const AcademicGroups = dynamic(() => import('./academic-groups').then(module => module.AcademicGroups), { loading });
const BoardProfiles = dynamic(() => import('./board-profiles').then(module => module.BoardProfiles), { loading });
const TeacherAllocations = dynamic(() => import('./teacher-allocations').then(module => module.TeacherAllocations), { loading });
const AcademicPublications = dynamic(() => import('./academic-publications').then(module => module.AcademicPublications), { loading });
const WorkspaceTimetable = dynamic(() => import('@/features/academics/components/workspace-timetable').then(module => module.WorkspaceTimetable), { loading });

const screens = {
  school: SchoolScreen,
  campuses: WorkspaceCampuses,
  academics: AcademicsScreen,
  timetable: WorkspaceTimetable,
  'staff-activity': WorkspaceStaffActivity,
  departments: WorkspaceDepartments,
  branding: BrandingScreen,
  settings: LifecycleScreen,
};

export function WorkspacePage({ section, view, record, initialClass }: {
  section: string;
  view?: string;
  record?: string;
  initialClass?: string;
}) {
  const {workspaceId,cloud,state,revision,refreshWorkspace} = useSetup();
  if (section === 'overview' || section === 'operations') return <SchoolOverview administration={section === 'operations'}/>;
  if (section === 'people') return <PeopleScreen key={JSON.stringify([view, record, initialClass])} initialView={view} initialRecord={record} initialClass={initialClass}/>;
  const meta = workspacePages.find(page => page.id === section)!;
  if (section==='academic-publications') return <>
    <WorkspaceHeader page title={meta.label} description={meta.description}/>
    {cloud&&workspaceId
      ? <div id="academic-publications"><AcademicPublications key={workspaceId} workspaceId={workspaceId} access="owner" onRefresh={refreshWorkspace}/></div>
      : <p>Connect your school workspace to publish calendars.</p>}
  </>;
  if (section==='teacher-allocations') return <>
    <WorkspaceHeader page title={meta.label} description={meta.description}/>
    {cloud&&workspaceId&&refreshWorkspace
      ? <TeacherAllocations key={workspaceId} workspaceId={workspaceId} state={state} revision={revision} onRefresh={refreshWorkspace}/>
      : <p>Connect your school workspace to manage teacher allocations.</p>}
  </>;
  if (section==='board-profiles') return <>
    <WorkspaceHeader page title={meta.label} description={meta.description}/>
    {cloud&&workspaceId
      ? <BoardProfiles key={workspaceId} workspaceId={workspaceId} access="owner" schoolBoard={state.school.board} timezone={state.school.timezone}/>
      : <p>Connect your school workspace to manage board profiles.</p>}
  </>;
  if (section==='academic-groups') return <>
    <WorkspaceHeader page title={meta.label} description={meta.description}/>
    {cloud&&workspaceId?<AcademicGroups key={workspaceId} workspaceId={workspaceId} access="owner"/>:<p>Connect your school workspace to manage groups and houses.</p>}
  </>;
  const Screen = screens[section as keyof typeof screens];
  if (section === 'staff-activity') return <SchoolOverviewPanel current={2}><Screen/></SchoolOverviewPanel>;
  return <><WorkspaceHeader page title={meta.label} description={meta.description}/>{section==='settings'&&<WorkspaceApprovalRouting/>}<Screen/>
    {section==='academics'&&cloud&&workspaceId&&<HousePointsPanel key={workspaceId} workspaceId={workspaceId} view="setup"/>}</>;
}
