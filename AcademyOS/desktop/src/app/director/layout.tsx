import type {ReactNode} from 'react';
import {DirectorFrame} from '@/features/director/components/frame';
import {directorWorkspace} from './workspace';
import {TenantGate} from '@/features/admin/components/tenant-gate';
import '../staff/staff.css';
import './director.css';

export const metadata = {title:'Director workspace · AcademyOS'};

export default async function Layout({children}:{children:ReactNode}) {
  const {workspaceId,school,year,name,email,photoUrl,department,campuses,hasCustomDepartment} = await directorWorkspace();
  return <TenantGate workspaceId={workspaceId} audience="staff"><DirectorFrame workspaceId={workspaceId} school={school}
    year={year} name={name} email={email} photoUrl={photoUrl} department={department} campuses={campuses}
    hasCustomDepartment={hasCustomDepartment}>{children}</DirectorFrame></TenantGate>;
}
