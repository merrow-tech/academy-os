'use client';

import {SampleAcademicContext,type SampleAcademicSource} from '@/shared/hooks/use-academic-resource';
import {createSampleAcademicSource} from '@/features/staff-shell/components/role-dashboard/sample-registers';
import {sampleWorkspace,sampleZone} from '@/features/staff-shell/components/role-dashboard/sample-school';
import {TransportIncidentInbox} from '@/features/transport/components/transport-incidents';
import {SchoolCalendar} from '@/features/academics/components/school-calendar';
import {BoardProfiles} from '@/features/school-setup/components/board-profiles';
import {useState,useSyncExternalStore,type ReactNode} from 'react';
import {AccountProfile} from '@/features/account/components/account-profile';
import {DirectorDayView, type DirectorDaySection} from '@/features/director/components/director-today';
import {boardReviewPage,directorGroups} from '@/features/director/components/navigation';
import {PageHeader} from '@/shared/ui/workspace-surface';
import {WorkspaceNavigationShell, type NavigationGroup} from '@/shared/ui/workspace-navigation-shell';
import {useTheme} from '@/shared/ui/theme-toggle';
import {previewDirectorDay, readPreviewAbsences} from './director-preview-data';
import '@/app/director/director.css';

const previewPrefix = '#director-preview-';
type PreviewSection = DirectorDaySection|'transport-incidents'|'school-calendar'|'board-profiles';
const previewSections:ReadonlySet<string> = new Set<PreviewSection>(['school-calendar','board-profiles','transport-incidents','today','classes-today','attendance-by-campus','teacher-activity']);
const relatedPreviews:Record<string,string> = {
  'marks-windows':'exams',
  'assigned-work':'academic-head',
  'family-notices':'communications',
  'admissions-pipeline':'admissions',
  'fee-collection':'finance',
  'sports':'sports',
  'facilities':'facilities',
  'medical-room':'medical',
  'counselling-trends':'counseling',
};

function sectionHref(page:string, query?:URLSearchParams) {
  if (relatedPreviews[page]) return '/platform/preview/'+relatedPreviews[page];
  return previewPrefix+page+(query?.size?'?'+query:'');
}

const groups:NavigationGroup[] = directorGroups.flatMap(group=>{
  const items = group.items.filter(item=>previewSections.has(item.id)||relatedPreviews[item.id])
    .map(item=>({id:item.id,label:item.label,icon:item.icon,href:sectionHref(item.id)}));
  return items.length?[{label:'label' in group?group.label:undefined,items}]:[];
});

function subscribeToLocation(update:()=>void) {
  window.addEventListener('hashchange',update);
  return ()=>window.removeEventListener('hashchange',update);
}

export function ProductPreview({previewActions,sample}:{previewActions?:ReactNode;sample?:SampleAcademicSource}) {
  const [source]=useState(()=>sample??createSampleAcademicSource());
  const {theme} = useTheme();
  const hash = useSyncExternalStore(subscribeToLocation,()=>window.location.hash,()=>'');
  const [sectionName,search] = hash.startsWith(previewPrefix)?hash.slice(previewPrefix.length).split('?'):[];
  const section = previewSections.has(sectionName)?sectionName as PreviewSection:'today';
  const query = new URLSearchParams(search);

  return <WorkspaceNavigationShell label="Director workspace preview" school="Greenfield School" year="2026–27 · Term 2"
    groups={groups} avatar="RS" theme={theme} embeddedHref={sectionHref(section)} brandHref={previewActions?'/platform/try-now#workspace':undefined} account={
      <AccountProfile name="Riya Shah" role="Director" school="Greenfield School" academicYear="2026–27" readOnly sessionActions={previewActions}/>
    }>
    <div className="director-page">
      {section==='transport-incidents'||section==='school-calendar'||section==='board-profiles'?<SampleAcademicContext.Provider value={source}>
        {section==='school-calendar'&&<SchoolCalendar workspaceId={sampleWorkspace}/>}
        {section==='board-profiles'&&<>
          <PageHeader title={boardReviewPage.label} description={boardReviewPage.description}
            icon={<boardReviewPage.icon size={24} strokeWidth={1.75}/>}/>
          <BoardProfiles workspaceId={sampleWorkspace} access="director" timezone={sampleZone}/>
        </>}
        {section==='transport-incidents'&&<TransportIncidentInbox workspaceId={sampleWorkspace} audience="director"/>}
      </SampleAcademicContext.Provider>:<DirectorDayView key={hash} day={previewDirectorDay} section={section} campus={query.get('campus')??undefined}
        teacher={query.get('teacher')??undefined} initialFilter={query.get('view')??undefined}
        previewHref={sectionHref} readAbsences={readPreviewAbsences}/> }
    </div>
  </WorkspaceNavigationShell>;
}
