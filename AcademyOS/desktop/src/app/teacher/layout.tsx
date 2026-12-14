import {TeacherProvider,type TeacherAccount} from '@/features/teacher/components/teacher-context';
import {redirect} from 'next/navigation';
import {liveSupabase} from '@/shared/lib/supabase/config';
import {serverSupabase} from '@/server/supabase/server';
import {adminSupabase} from '@/server/supabase/admin';
import {staffAccount} from '@/server/tenancy/staff';
import {selectedStaffWorkspace} from '@/server/auth/account-access';
import {schoolLogoObjectPath} from '@/features/school-setup/lib/campuses';
import {schoolFilesBucket} from '@/features/staff-shell/lib/staff-tasks';
import {accountProfilePhoto,profileName} from '@/features/account/server/profile';
import {TeacherShell} from '@/features/teacher/components/teacher-shell';
import {SchoolTimeProvider} from '@/shared/ui/school-timestamp';
import {ChangeFeedProvider} from '@/shared/hooks/change-feed-provider';
import {TenantGate} from '@/features/admin/components/tenant-gate';
import '../workspace/workspace.css';
import '../workspace/workspace-theme.css';
import './teacher.css';
export const metadata={title:'Teacher workspace · AcademyOS',description:'Your classes, lessons and teaching day in one calm workspace. Interactive teacher UI preview.'};
// One-hour signed URLs are reused for up to 45 minutes per object instead of signing on every page load.
// The object path is derived from the signed-in teacher's own account and school, as before.
const signedUrls=new Map<string,{url:string;until:number}>();
async function signedUrl(bucket:string,path:string){
 const key=bucket+'/'+path,now=Date.now(),hit=signedUrls.get(key);
 if(hit&&hit.until>now)return hit.url;
 const {data}=await adminSupabase().storage.from(bucket).createSignedUrl(path,3600);
 if(!data?.signedUrl){signedUrls.delete(key);return undefined}
 if(signedUrls.size>1000)signedUrls.clear();
 signedUrls.set(key,{url:data.signedUrl,until:now+45*60_000});
 return data.signedUrl;
}
export default async function TeacherLayout({children}:{children:React.ReactNode}){
 let account:TeacherAccount|null=null;
 if(liveSupabase){
  const client=await serverSupabase(),{data:{user}}=await client.auth.getUser();
  if(!user)redirect('/login?next=/teacher');
  const {workspaceId}=await selectedStaffWorkspace();
  const staff=await staffAccount(user.id,undefined,workspaceId,{email:user.email,requiredRole:'Teacher'});
  if(!staff)redirect('/staff');
  const {schoolLogo,...teacher}=staff;
  const schoolLogoPath=schoolLogoObjectPath(schoolLogo,teacher.workspaceId);
  const [photoUrl,schoolLogoUrl]=await Promise.all([
   accountProfilePhoto(user),
   schoolLogoPath?signedUrl(schoolFilesBucket,schoolLogoPath):undefined,
  ]);
  account={...teacher,schoolLogoUrl,member:{...teacher.member,name:profileName(user)||teacher.member.name,email:user.email||teacher.member.email},profile:{photoUrl}};

 }
 return <TenantGate workspaceId={account?.workspaceId} audience="staff">
  <TeacherProvider account={account}>
   <ChangeFeedProvider workspaceId={account?.workspaceId}>
    <SchoolTimeProvider timezone={account?.timezone ?? 'UTC'}>
     <TeacherShell>{children}</TeacherShell>
    </SchoolTimeProvider>
   </ChangeFeedProvider>
  </TeacherProvider>
 </TenantGate>;
}
