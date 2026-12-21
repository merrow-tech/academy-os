import type {NextRequest} from 'next/server';
import {tenantWriteCheck} from '@/features/admin/server/tenant-access';
import {groupIdText,parseGroupWrite,type GroupAccess,type GroupStudent,type GroupWrite} from '@/features/school-setup/lib/academic-groups';
import {routeFailure} from '@/server/http/failure';
import {academicReply} from '@/server/http/reply';
import {isSameOrigin} from '@/server/http/request-origin';
import {academicScope} from '@/server/tenancy/academic-scope';
import {staffCampuses} from '@/server/tenancy/staff';
import {isUuid} from '@/shared/lib/ids';

type GroupRequest = GroupWrite
  | {action:'read';values:{campusId?:string}}
  | {action:'history';values:{campusId:string;id:string;before?:number}};

function failure(error:unknown) {
  return routeFailure(error,[
    {code:'42501',status:403,error:'You do not have access to these groups.'},
    {code:'22023',status:400,db:'prefer',error:'Check the group details and try again.'},
    {code:'40001',status:409,db:'prefer',error:'School records changed. Reload the groups and try again.'},
    {code:'23505',status:409,error:'A group with this name or ID already exists.'},
  ],{missing:'Academic groups are waiting for the school database update.',
    unreachable:'Could not reach academic groups. Please try again.'});
}

function validAccess(access:unknown):access is GroupAccess {
  return access==='owner' || access==='principal' || access==='office';
}

async function run(workspaceId:unknown,access:unknown,{action,values}:GroupRequest) {
  if (!isUuid(workspaceId) || !validAccess(access))
    return academicReply({error:'Choose a valid school and role.'},400);
  try {
    const scope=await academicScope(workspaceId,access);
    if (scope.failure) return scope.failure;
    if (access!=='owner') {
      const campuses=scope.memberId ? staffCampuses(scope.state,scope.memberId) : [];
      if (!campuses.some(campus=>values.campusId===undefined || campus.id===values.campusId))
        return academicReply({error:'Choose a campus assigned to you.'},403);
    }
    if (action!=='read' && action!=='history') {
      const blocked=await tenantWriteCheck(workspaceId);
      if (blocked) return academicReply({error:blocked.error,code:blocked.code},blocked.status);
    }
    const {data,error}=await scope.admin.rpc('academyos_academic_groups',{
      p_workspace:workspaceId,p_revision:scope.revision,p_actor:scope.userId,p_member:scope.memberId??null,
      p_action:action,p_values:values,
    });
    if (error) return failure(error);
    if (action!=='read') return academicReply(data);
    // The RPC determines campus and enrolment. Add the grade from that class, never the student's profile.
    const grades=new Map(scope.state.classes?.filter(section=>section.campusId===data.campusId)
      .map(section=>[section.id,section.grade]));
    return academicReply({...data,subjectProfiles:scope.state.academic.subjectProfiles??[],
      students:data.students.map((student:Omit<GroupStudent,'grade'>)=>({...student,grade:grades.get(student.classId)??''}))});
  } catch (error) {return failure(error);}
}

export async function GET(request:NextRequest) {
  const params=request.nextUrl.searchParams;
  const workspaceId=params.get('workspaceId'),access=params.get('access');
  const campusId=params.get('campusId'),id=params.get('id'),before=params.get('before');
  if (campusId!==null && !groupIdText(campusId))
    return academicReply({error:'Choose a valid campus.'},400);
  if (id===null && before===null)
    return run(workspaceId,access,{action:'read',values:campusId ? {campusId} : {}});
  if (!campusId || !isUuid(id) || (before!==null && (!/^[1-9]\d*$/.test(before) || !Number.isSafeInteger(Number(before)))))
    return academicReply({error:'Choose a valid group and history page.'},400);
  return run(workspaceId,access,{action:'history',values:{campusId,id,...(before ? {before:Number(before)} : {})}});
}

export async function POST(request:NextRequest) {
  if (!isSameOrigin(request)) return academicReply({error:'Invalid request origin.'},403);
  const body=await request.json().catch(()=>null);
  let write:GroupWrite;
  try {write=parseGroupWrite(body);}
  catch (error) {return academicReply({error:error instanceof Error ? error.message : 'Check the group details.'},400);}
  return run(body.workspaceId,body.access,write);
}
