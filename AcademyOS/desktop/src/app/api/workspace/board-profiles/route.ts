import type {NextRequest} from 'next/server';
import {tenantWriteCheck} from '@/features/admin/server/tenant-access';
import {boardWriteAccess,isBoardAccess,parseBoardRead,parseBoardWrite,
  type BoardRead,type BoardWrite} from '@/features/school-setup/lib/board-profiles';
import {routeFailure} from '@/server/http/failure';
import {academicReply} from '@/server/http/reply';
import {isSameOrigin} from '@/server/http/request-origin';
import {academicScope} from '@/server/tenancy/academic-scope';
import {isUuid} from '@/shared/lib/ids';

function failure(error:unknown) {
  return routeFailure(error,[
    {code:'42501',status:403,error:'You do not have access to this board profile.'},
    {code:'22023',status:400,db:'prefer',error:'Check the board profile and try again.'},
    {code:'40001',status:409,db:'prefer',error:'The board profile changed. Refresh and try again.'},
    {code:'23505',status:409,error:'This version already exists. Refresh the board profile.'},
  ],{missing:'Board profiles are waiting for the school database update.',
    unreachable:'Could not reach board profiles. Please try again.'});
}

async function run(workspaceId:unknown,access:unknown,{action,values}:BoardRead|BoardWrite) {
  if (!isUuid(workspaceId) || !isBoardAccess(access))
    return academicReply({error:'Choose a valid school and role.'},400);
  try {
    const scope=await academicScope(workspaceId,access);
    if (scope.failure) return scope.failure;
    // An owner can hold additional staff roles. Reviews always need a different account.
    if (access==='director' && (!scope.memberId || scope.userId===scope.ownerId))
      return academicReply({error:'Review board profiles with a separate Director account.'},403);
    if (action!=='read' && action!=='history') {
      if (access!==boardWriteAccess(action))
        return academicReply({error:'Your role cannot perform this board profile action.'},403);
      const blocked=await tenantWriteCheck(workspaceId);
      if (blocked) return academicReply({error:blocked.error,code:blocked.code},blocked.status);
    }
    const {data,error}=await scope.admin.rpc('academyos_board_profiles',{
      p_workspace:workspaceId,p_revision:scope.revision,p_actor:scope.userId,p_member:scope.memberId??null,
      p_action:action,p_values:values,
    });
    return error ? failure(error) : academicReply(data);
  } catch (error) {return failure(error);}
}

export async function GET(request:NextRequest) {
  const params=request.nextUrl.searchParams;
  let read:BoardRead;
  try {read=parseBoardRead(params);}
  catch (error) {return academicReply({error:error instanceof Error ? error.message : 'Check the history page.'},400);}
  return run(params.get('workspaceId'),params.get('access'),read);
}

export async function POST(request:NextRequest) {
  if (!isSameOrigin(request)) return academicReply({error:'Invalid request origin.'},403);
  const body=await request.json().catch(()=>null);
  let write:BoardWrite;
  try {write=parseBoardWrite(body);}
  catch (error) {return academicReply({error:error instanceof Error ? error.message : 'Check the board profile.'},400);}
  return run(body.workspaceId,body.access,write);
}
