'use client';

import {useSectionNavigation} from '@/shared/hooks/use-section-navigation';
import { useRef, useState, type ReactNode } from 'react';
import { AccountProfile } from '@/features/account/components/account-profile';
import { ProfileAvatar, type ProfileIdentity } from '@/features/account/components/profile-avatar';
import { ApplicationShell, type WorkspaceLink } from '@/shared/ui/application-shell';
import { DemoSignOut } from '@/features/account/components/demo-session-gate';
import { DashIcon as Icon } from '@/shared/ui/dashboard-icons';
import { GooeySearch, SearchTrigger } from '@/shared/ui/gooey-search';
import { Modal } from '@/shared/ui/primitives';
import { WorkspaceRoleSwitcher } from './workspace-role-switcher';
import { PasswordResetHelp } from '@/features/it/components/it-password-reset-requests';
import { ChangeFeedProvider } from '@/shared/hooks/change-feed-provider';
import { configChange } from '@/shared/lib/change-feed';

// Server-rendered parts of the staff page (school details, tasks, department summary numbers) read these tables.
const staffRefreshSources = [configChange, 'invitations', 'hr_', 'library', 'report_runs', 'admission', 'fee_', 'exam_', 'front_office_mail', 'visitor_log'];

export function StaffWorkspaceFrame({ workspaceId, school, session, name, role, email, photoUrl, department, campuses, children, anchors, overviewLabel = 'Overview', previewActions }: {
  workspaceId: string;
  school: string;
  session: string;
  name: string;
  role: string;
  email?: string;
  photoUrl?: string;
  department?: string;
  campuses?: readonly string[];
  children: ReactNode;
  anchors: WorkspaceLink[];
  overviewLabel?: string;
  previewActions?: ReactNode;
}) {
  const [dialog, setDialog] = useState<'search' | 'account' | null>(null);
  const [query, setQuery] = useState('');
  const [profile, setProfile] = useState<ProfileIdentity>();
  const profileButton = useRef<HTMLButtonElement>(null);
  const identity = profile ?? {name,photoUrl};
  const links = [{ id: 'overview', label: overviewLabel, icon: 'home', href: '#staff-overview' }, ...anchors];
  const {active, jump, scroller} = useSectionNavigation(links.map(link => ({id: link.id, target: link.href.slice(1)})));
  function navigate(anchor: WorkspaceLink) {
    setDialog(null);
    jump({id: anchor.id, target: anchor.href.slice(1)});
  }
  const results = links.filter(link => link.label.toLowerCase().includes(query.trim().toLowerCase()));
  return <ApplicationShell sectionPicker scrollRef={scroller} className={previewActions?'staff-workspace staff-role-preview':'staff-workspace'} label={role + ' workspace'} institution={school} session={session} activeId={active}
    status={previewActions?'Sample data':undefined} brandHref={previewActions?'/platform/try-now':'/'}
    sections={[
      { id: 'overview', label: 'Overview', icon: 'home', links: [{ ...links[0], onSelect: () => navigate(links[0]) }] },
      { id: 'work', label: 'School work', icon: 'file', links: anchors.map(anchor => ({ ...anchor, onSelect: () => navigate(anchor) })) },
    ]}
    search={<SearchTrigger commandKey aria-label="Search school pages" aria-haspopup="dialog" onClick={() => { setQuery(''); setDialog('search'); }}>Search school pages</SearchTrigger>}
    actions={<button ref={profileButton} className="app-icon-button app-avatar" type="button" title="Profile" aria-label="Your account" aria-haspopup="dialog"
      aria-expanded={dialog === 'account'} onClick={() => setDialog('account')}><ProfileAvatar {...identity}/></button>}
    overlays={<>
      {dialog === 'account' && <Modal title="My profile" eyebrow="" className="account-profile-dialog" mobileSheet
        returnFocus={profileButton} closeOnBackdrop={false} onClose={() => setDialog(null)}>
        <AccountProfile {...identity} email={email} school={school} role={role} department={department} campuses={campuses} academicYear={session}
          schoolDirectory readOnly={Boolean(previewActions)} onSaved={setProfile}
          workspaceActions={previewActions ? undefined : <WorkspaceRoleSwitcher workspaceId={workspaceId} currentRole={role}/>}
          securityActions={previewActions ? undefined : <PasswordResetHelp workspaceId={workspaceId}/>}
          sessionActions={previewActions ?? <DemoSignOut showProgress/>}/>
      </Modal>}
      {dialog === 'search' && <Modal title="Search school pages" eyebrow="" className="app-search-dialog" onClose={() => setDialog(null)}>
        <div className="modal-body"><GooeySearch aria-label="Find a page" placeholder="Find a page" value={query} onChange={event => setQuery(event.target.value)}/>
          <div className="app-switcher-links">{results.map(result => <a key={result.id} href={result.href} onClick={event => { event.preventDefault(); navigate(result); }}>{result.label}<Icon name="arrow" size={14}/></a>)}</div>
          {!results.length && <p className="app-empty-copy" role="status">No matching pages.</p>}
        </div>
      </Modal>}
    </>}
  ><div id="staff-overview" className="app-data-stack"><ChangeFeedProvider workspaceId={previewActions ? undefined : workspaceId} refreshOn={staffRefreshSources}>{children}</ChangeFeedProvider></div></ApplicationShell>;
}
