'use client';

import {GraduationCap} from 'lucide-react';
import {useAcademicResource} from '@/shared/hooks/use-academic-resource';

export function AlumniPreferencesLink() {
  const {data} = useAcademicResource<{available: boolean}>('/api/account/alumni-consent?availability=1', false, []);
  if (!data?.available) return null;
  return <a className="button" href="/dashboard/alumni" data-ph-no-capture>
    <GraduationCap size={17} aria-hidden="true"/>Manage alumni invitations
  </a>;
}
