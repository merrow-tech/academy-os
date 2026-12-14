import type {NextRequest} from 'next/server';
import {tenantWriteCheck} from '@/features/admin/server/tenant-access';
import {academicScope} from '@/server/tenancy/academic-scope';
import {routeFailure} from '@/server/http/failure';
import {isSameOrigin} from '@/server/http/request-origin';
import {academicReply} from '@/server/http/reply';
import {isUuid} from '@/shared/lib/ids';
import {validTaskDate} from '@/shared/lib/dates';

function failure(error:unknown) {
  return routeFailure(error,[
    {code:'40001',status:409,db:'only'},
    {code:'23505',status:409,error:'The batch changed. Reload the rollover.'},
    {code:'22023',status:400,db:'only'},
    {code:'42501',status:403,db:'only'},
  ],{missing:'Student rollover is waiting for the school database update.',
    unreachable:'Could not reach the rollover register. Please try again.'});
}

function validText(value:unknown,max=64):value is string {
  return typeof value==='string' && value.trim().length>0 && value.length<=max && !/[\x00-\x1f\x7f]/.test(value);
}

function validPreview(value:unknown) {
  if (!value || typeof value!=='object') return false;
  const {name,start,end,rows}=value as Record<string,unknown>;
  if (!validText(name,40) || !validTaskDate(start) || !validTaskDate(end) || start>=end ||
      !Array.isArray(rows) || !rows.length || rows.length>10000) return false;
  const ids=new Set<string>();
  for(const row of rows) {
    if (!row || !validText(row.studentId) || ids.has(row.studentId) || !validText(row.sourceId) ||
        !['promote','retain','transfer','graduate'].includes(row.action) ||
        (row.action==='graduate' ? row.destinationId!==null : !validText(row.destinationId))) return false;
    ids.add(row.studentId);
  }
  return true;
}

async function run(workspaceId:unknown,access:unknown,action:string,payload:object,revision?:number) {
  if (!isUuid(workspaceId) || (access!=='staff' && access!=='owner')) return academicReply({error:'Choose a school workspace.'},400);
  try {
    const scope=await academicScope(workspaceId,access==='owner'?'owner':'admissions');
    if(scope.failure) return scope.failure;
    if(revision!==undefined) {
      if (revision!==scope.revision) return academicReply({error:'School records changed. Reload the rollover.'},409);
      const blocked=await tenantWriteCheck(workspaceId);
      if(blocked) return academicReply({error:blocked.error,code:blocked.code},blocked.status);
    }
    const {data,error}=await scope.admin.rpc('academyos_student_rollover',{
      p_workspace:workspaceId,p_revision:scope.revision,p_actor:scope.userId,p_member:scope.memberId??null,
      p_action:action,p_payload:payload,
    });
    return error?failure(error):academicReply(data);
  }catch(error){return failure(error)}
}

export async function GET(request:NextRequest) {
  const params=request.nextUrl.searchParams;
  const batchId=params.get('batchId');
  if(batchId!==null && !isUuid(batchId)) return academicReply({error:'Choose a valid batch.'},400);
  return run(params.get('workspaceId'),params.get('access')??'staff',batchId?'history':'read',batchId?{batchId}:{});
}

export async function POST(request:NextRequest) {
  if(!isSameOrigin(request)) return academicReply({error:'Invalid request origin.'},403);
  const {workspaceId,access,revision,action,payload}=await request.json().catch(()=>null)??{};
  if(!Number.isSafeInteger(revision) || (action==='preview' ? !validPreview(payload)
    : !['approve','cancel','apply'].includes(action) || !isUuid(payload?.batchId) || (action==='approve' && typeof payload.startNow!=='boolean'))) {
    return academicReply({error:'Check the academic year and all student decisions.'},400);
  }
  return run(workspaceId,access,action,payload,revision);
}
