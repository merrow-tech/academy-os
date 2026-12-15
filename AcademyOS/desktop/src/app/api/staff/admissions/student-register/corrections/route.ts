import type {NextRequest} from 'next/server';
import {tenantWriteCheck} from '@/features/admin/server/tenant-access';
import type {CorrectionAction} from '@/features/people/lib/student-corrections';
import {academicScope} from '@/server/tenancy/academic-scope';
import {academicReply} from '@/server/http/reply';
import {routeFailure} from '@/server/http/failure';
import {isSameOrigin} from '@/server/http/request-origin';
import {validTaskDate} from '@/shared/lib/dates';
import {isUuid} from '@/shared/lib/ids';

function fail(error:unknown) {
  return routeFailure(error,[
    {code:'42501',status:403,db:'only'},
    {code:'40001',status:409,db:'only'},
    {code:'23505',status:409,error:'A record or request already uses those details. Reload and check both students.'},
    {code:'22023',status:400,db:'only'},
  ],{missing:'The school database needs the student corrections update.',
    unreachable:'Could not reach the Student Master Register. Reload and try again.'});
}

const text=(s:unknown,limit:number,min=1):s is string=>
  typeof s==='string' && s.trim().length>=min && s.length<=limit && !/[\x00-\x1f\x7f]/.test(s);

function parse(input:Record<string,unknown>):CorrectionAction|null {
  const {action,requestId,studentId,duplicateId,name,admissionNo,birthDate,reason}=input;
  if(action==='approve'||action==='decline'){
    const comment=input.comment??'';
    return isUuid(requestId)&&text(comment,500,action==='decline'?1:0)
      ?{action,requestId,comment:comment.trim()}:null;
  }
  if(!text(studentId,64)||!text(reason,500))return null;
  if(action==='merge'&&text(duplicateId,64)&&studentId!==duplicateId)
    return {action,studentId,duplicateId,reason:reason.trim()};
  if(action==='correct'&&text(name,120,2)&&text(admissionNo,64)&&(birthDate===null||validTaskDate(birthDate)))
    return {action,studentId,name:name.trim(),admissionNo:admissionNo.trim(),birthDate,reason:reason.trim()};
  return null;
}

async function run(workspaceId:string,action:CorrectionAction['action']|'read',payload:object,revision?:number) {
  try {
    const scope=await academicScope(workspaceId,'admissions');
    if(scope.failure)return scope.failure;
    if(action!=='read'){
      if(revision!==scope.revision)return academicReply({error:'School records changed. Reload before continuing.'},409);
      const blocked=await tenantWriteCheck(workspaceId);
      if(blocked)return academicReply({error:blocked.error,code:blocked.code},blocked.status);
    }
    const {data,error}=await scope.admin.rpc('academyos_student_corrections',{
      p_workspace:workspaceId,p_actor:scope.userId,p_member:scope.memberId,p_revision:scope.revision,
      p_action:action,p_payload:payload,
    });
    return error?fail(error):academicReply(data);
  } catch(error){return fail(error)}
}

export async function GET(request:NextRequest) {
  const params=request.nextUrl.searchParams;
  const workspaceId=params.get('workspaceId'),studentId=params.get('studentId');
  if(!isUuid(workspaceId)||(studentId!==null&&!text(studentId,64)))
    return academicReply({error:'Choose a school and a valid student.'},400);
  return run(workspaceId,'read',{studentId});
}

export async function POST(request:NextRequest) {
  if(!isSameOrigin(request))return academicReply({error:'Invalid request origin.'},403);
  const body=await request.json().catch(()=>null);
  if(!body||!isUuid(body.workspaceId)||!Number.isSafeInteger(body.revision))
    return academicReply({error:'Reload the school register.'},400);
  const values=parse(body);
  if(!values)return academicReply({error:'Check the student details, reason and review decision.'},400);
  const {action,...payload}=values;
  return run(body.workspaceId,action,payload,body.revision);
}
