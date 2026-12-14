'use client';

import {usePathname,useRouter} from 'next/navigation';
import {ChangeFeedProvider} from '@/shared/hooks/change-feed-provider';
import {createContext,useContext,useEffect,useState,type ReactNode} from 'react';
import {AccountProfile} from '@/features/account/components/account-profile';
import {ProfileAvatar,type ProfileIdentity} from '@/features/account/components/profile-avatar';
import type {ApprovalQueue} from '@/features/communications/lib/approvals';
import {ApprovalsInbox} from '@/features/communications/components/approvals-inbox';
import {DemoSignOut} from '@/features/account/components/demo-session-gate';
import {PasswordResetHelp} from '@/features/it/components/it-password-reset-requests';
import {useTheme} from '@/shared/ui/theme-toggle';
import {TransportIncidentAlerts} from '@/features/transport/components/transport-incidents';
import {useAcademicResource} from '@/shared/hooks/use-academic-resource';
import {WorkspaceRoleSwitcher} from '@/features/staff-shell/components/workspace-role-switcher';
import {WorkspaceNavigationShell,type NavigationGroup} from '@/shared/ui/workspace-navigation-shell';
import {directorGroups,legacyDirectorPage} from './navigation';

const PendingApprovals = createContext<ReturnType<typeof useAcademicResource<ApprovalQueue>>|undefined>(undefined);

export function DirectorFrame({workspaceId,school,year,name,email,photoUrl,department,campuses,hasCustomDepartment,children}:{
  workspaceId:string;
  school:string;
  year:string;
  name:string;
  email?:string;
  photoUrl?:string;
  department?:string;
  campuses:readonly string[];
  hasCustomDepartment?:boolean;
  children:ReactNode;
}) {
  const {theme,toggleTheme} = useTheme();
  const [profile,setProfile] = useState<ProfileIdentity>();
  const identity = profile ?? {name,photoUrl};
  const pathname = usePathname();
  const router = useRouter();
  const query = new URLSearchParams({workspaceId,view:'director',tab:'pending',page:'0'});
  const pending = useAcademicResource<ApprovalQueue>('/api/staff/approvals?'+query,true);
  const groups:NavigationGroup[] = directorGroups.map(group=>({
    label:'label' in group?group.label:undefined,
    items:group.items.map(item=>({...item,badge:item.id==='approvals-inbox'?pending.data?.pending:undefined})),
  }));
  useEffect(()=>{
    if (pathname!=='/director') return;
    function redirectLegacyAnchor() {
      const target = legacyDirectorPage(location.hash.slice(1));
      if (target) router.replace(target.href+location.search);
    }
    redirectLegacyAnchor();
    window.addEventListener('hashchange',redirectLegacyAnchor);
    return ()=>window.removeEventListener('hashchange',redirectLegacyAnchor);
  },[pathname,router]);

  return <PendingApprovals.Provider value={pending}>
    <WorkspaceNavigationShell label="Director workspace" school={school} year={year} groups={groups}
      avatar={<ProfileAvatar {...identity}/>} theme={theme}
      account={<AccountProfile {...identity} email={email} school={school} role="Director" department={department}
        campuses={campuses} academicYear={year} schoolDirectory onSaved={setProfile}
        workspaceActions={<>
          {hasCustomDepartment&&<a className="button" href="/staff/department">Department tools</a>}
          <WorkspaceRoleSwitcher workspaceId={workspaceId} currentRole="Director"/>
          <button type="button" className="button" role="switch" aria-checked={theme==='dark'} onClick={toggleTheme}>Dark mode</button>
        </>}
        securityActions={<PasswordResetHelp workspaceId={workspaceId}/>}
        sessionActions={<DemoSignOut showProgress/>}/>}>
      <ChangeFeedProvider workspaceId={workspaceId}>
      <TransportIncidentAlerts workspaceId={workspaceId} audience="director" hideBanner={pathname==='/director/transport-incidents'}/>
      {children}
      </ChangeFeedProvider>
    </WorkspaceNavigationShell>
  </PendingApprovals.Provider>;
}

export function DirectorApprovals({workspaceId}:{workspaceId:string}) {
  const pending = useContext(PendingApprovals);
  return <ApprovalsInbox workspaceId={workspaceId} view="director" pendingPage={pending}/>;
}
