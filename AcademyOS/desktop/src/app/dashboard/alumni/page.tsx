import {ArrowLeft} from 'lucide-react';
import {redirect} from 'next/navigation';
import {DemoSignOut} from '@/features/account/components/demo-session-gate';
import {verifiedAccountEmail} from '@/features/account/server/account-onboarding';
import {AlumniConsent} from '@/features/alumni/components/alumni-consent';
import {serverSupabase} from '@/server/supabase/server';
import {liveSupabase} from '@/shared/lib/supabase/config';
import {EntryScene, EntryWindow} from '@/shared/ui/mac-entry';
import './page.css';

export const metadata = {
  title: 'Alumni preferences · AcademyOS',
  robots: {index: false, follow: false},
  referrer: 'no-referrer' as const,
};

// A graduate can withdraw even if their school portal is no longer accessible.
export default async function Page() {
  if (!liveSupabase) redirect('/workspace');
  const {data: {user}} = await (await serverSupabase()).auth.getUser();
  if (!verifiedAccountEmail(user)) redirect('/login');

  return <EntryScene menuEnd={<DemoSignOut/>}>
    <main className="mac-entry-stage" id="main">
      <EntryWindow title="Your account" symbol="workspace" size="lg" className="account-alumni"
        toolbarEnd={<a className="button" href="/dashboard"><ArrowLeft size={15} aria-hidden="true"/>Back to dashboard</a>}>
        <h1>Contact preferences</h1>
        <AlumniConsent/>
      </EntryWindow>
    </main>
  </EntryScene>;
}
