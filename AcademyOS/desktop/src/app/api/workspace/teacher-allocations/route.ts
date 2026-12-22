import type {NextRequest} from 'next/server';
import {academicToday} from '@/features/academics/lib/academic-timetable';
import {tenantWriteCheck} from '@/features/admin/server/tenant-access';
import {allocationError,parseAllocationRead,parseAllocationWrite,
  type AllocationWrite} from '@/features/school-setup/lib/teacher-allocations';
import {routeFailure} from '@/server/http/failure';
import {academicReply} from '@/server/http/reply';
import {isSameOrigin} from '@/server/http/request-origin';
import {academicScope} from '@/server/tenancy/academic-scope';
import {isUuid} from '@/shared/lib/ids';

function failure(error:unknown) {
  return routeFailure(error,[
    {code:'42501',status:403,error:'School Admin access is required.'},
    {code:'22023',status:400,db:'prefer',error:'Check the teacher assignment.'},
    {code:['40001','P0001'],status:409,db:'prefer',error:'The school changed. Refresh and try again.'},
    {code:['23505','23P01'],status:409,error:'Another assignment overlaps these dates. Refresh and review it.'},
  ],{missing:'Teacher allocations are waiting for the school database update.',
    unreachable:'Could not load teacher allocations. Please try again.'});
}

type Operation={action:'read';values:{before?:number}} | (AllocationWrite & {revision:number});

async function run(workspaceId:unknown,operation:Operation) {
  if (!isUuid(workspaceId)) return academicReply({error:'Choose a valid school.'},400);
  try {
    const scope=await academicScope(workspaceId,'owner');
    if (scope.failure) return scope.failure;
    if (operation.action!=='read') {
      if (operation.revision!==scope.revision)
        return academicReply({error:'The school changed. Refresh and review the assignments.'},409);
      const blocked=await tenantWriteCheck(workspaceId);
      if (blocked) return academicReply({error:blocked.error,code:blocked.code},blocked.status);
      const invalid=allocationError(scope.state,operation,academicToday(scope.state));
      if (invalid) return academicReply({error:invalid},400);
    }
    const {data,error}=await scope.admin.rpc('academyos_teacher_allocations',{
      p_workspace:workspaceId,p_actor:scope.userId,p_revision:scope.revision,
      p_action:operation.action,p_values:operation.values,
    });
    return error ? failure(error) : academicReply(data);
  } catch (error) {return failure(error);}
}

export async function GET(request:NextRequest) {
  const params=request.nextUrl.searchParams;
  try {
    return run(params.get('workspaceId'),{action:'read',values:parseAllocationRead(params)});
  } catch (error) {return academicReply({error:error instanceof Error ? error.message : 'Check the history page.'},400);}
}

export async function POST(request:NextRequest) {
  if (!isSameOrigin(request)) return academicReply({error:'Invalid request origin.'},403);
  const body=await request.json().catch(()=>null);
  try {
    return run(body?.workspaceId,parseAllocationWrite(body));
  } catch (error) {return academicReply({error:error instanceof Error ? error.message : 'Check the assignment details.'},400);}
}
