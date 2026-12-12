import type {NextRequest} from 'next/server';
import {tenantWriteCheck} from '@/features/admin/server/tenant-access';
import {validIdentifierText} from '@/features/people/lib/student-identifiers';
import {transferReasonLimit} from '@/features/people/lib/student-transfers';
import {routeFailure} from '@/server/http/failure';
import {academicReply} from '@/server/http/reply';
import {isSameOrigin} from '@/server/http/request-origin';
import {academicScope} from '@/server/tenancy/academic-scope';
import {validTaskDate} from '@/shared/lib/dates';
import {isUuid} from '@/shared/lib/ids';

function failure(error:unknown) {
  return routeFailure(error,[
    {code:'40001',status:409,db:'only'},
    {code:'23505',status:409,error:'A transfer is already scheduled. Reload the record.'},
    {code:'22023',status:400,db:'only'},
    {code:'42501',status:403,db:'only'},
  ],{missing:'Student transfers are waiting for the school database update.',
    unreachable:'Student transfers could not be reached. Try again shortly.'});
}

export async function GET(request:NextRequest) {
  const params=request.nextUrl.searchParams;
  const workspaceId=params.get('workspaceId');
  const studentId=params.get('studentId');
  if (!isUuid(workspaceId) || !validIdentifierText(studentId,64))
    return academicReply({error:'Choose a valid student record.'},400);
  try {
    const scope=await academicScope(workspaceId,'admissions');
    if (scope.failure) return scope.failure;
    const {data,error}=await scope.admin.rpc('academyos_read_student_transfers',{
      p_workspace:workspaceId,p_revision:scope.revision,p_actor:scope.userId,p_member:scope.memberId,p_student:studentId,
    });
    return error ? failure(error) : academicReply(data);
  } catch (error) {return failure(error)}
}

export async function POST(request:NextRequest) {
  if (!isSameOrigin(request)) return academicReply({error:'Invalid request origin.'},403);
  const {workspaceId,studentId,revision,source,destination,effectiveOn,reason,cancelId}=await request.json().catch(()=>null) ?? {};
  const cancel=cancelId!==undefined;
  if (!isUuid(workspaceId) || !validIdentifierText(studentId,64) || !Number.isSafeInteger(revision) ||
      (cancel ? !isUuid(cancelId) : !validIdentifierText(source,64) || !validIdentifierText(destination,64) ||
        source===destination || !validTaskDate(effectiveOn) || typeof reason!=='string' ||
        !validIdentifierText(reason.trim(),transferReasonLimit)))
    return academicReply({error:'Check the student, destination, date and reason.'},400);
  try {
    const scope=await academicScope(workspaceId,'admissions');
    if (scope.failure) return scope.failure;
    if (scope.revision!==revision) return academicReply({error:'The roster changed. Reload the student record.'},409);
    const blocked=await tenantWriteCheck(workspaceId);
    if (blocked) return academicReply({error:blocked.error,code:blocked.code},blocked.status);
    const {error}=await scope.admin.rpc('academyos_write_student_transfer',{
      p_workspace:workspaceId,p_revision:scope.revision,p_actor:scope.userId,p_member:scope.memberId,p_student:studentId,
      p_source:cancel?null:source,p_destination:cancel?null:destination,p_effective:cancel?null:effectiveOn,
      p_reason:cancel?null:reason.trim(),p_cancel:cancelId ?? null,
    });
    return error ? failure(error) : academicReply({saved:true});
  } catch (error) {return failure(error)}
}
