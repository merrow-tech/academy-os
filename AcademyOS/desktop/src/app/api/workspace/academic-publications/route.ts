import type {NextRequest} from 'next/server';
import {academicTimezone} from '@/features/academics/lib/academic-timetable';
import {tenantWriteCheck} from '@/features/admin/server/tenant-access';
import {
  parsePublicationRead,parsePublicationWrite,publicationError,publicationGaps,publicationWriteAccess,
  yearCalendar,type PublicationData,
} from '@/features/school-setup/lib/academic-publications';
import type {Allocation} from '@/features/school-setup/lib/teacher-allocations';
import {routeFailure} from '@/server/http/failure';
import {academicReply} from '@/server/http/reply';
import {isSameOrigin} from '@/server/http/request-origin';
import {academicScope} from '@/server/tenancy/academic-scope';
import {isUuid} from '@/shared/lib/ids';

function failure(error:unknown) {
  return routeFailure(error,[
    {code:'42501',status:403,error:'You do not have access to this school calendar action.'},
    {code:'22023',status:400,db:'prefer',error:'Check the academic calendar details.'},
    {code:['40001','P0001'],status:409,db:'prefer',error:'The school calendar changed. Refresh and try again.'},
    {code:['23505','23P01'],status:409,error:'Another calendar version conflicts with this update. Refresh and review it.'},
  ],{missing:'Academic year publishing is waiting for the school database update.',
    unreachable:'Could not reach academic year publishing. Try again shortly.'});
}

type Operation={action:'read';values:ReturnType<typeof parsePublicationRead>} | ReturnType<typeof parsePublicationWrite>;
type CalendarResult=Omit<PublicationData,'timezone'|'campuses'|'gaps'>&{allocations:Allocation[]};

async function run(workspaceId:unknown,access:unknown,operation:Operation) {
  if (!isUuid(workspaceId)||(access!=='owner'&&access!=='coordinator'))
    return academicReply({error:'Choose a valid school and calendar role.'},400);
  try {
    const scope=await academicScope(workspaceId,access==='owner'?'owner':'staff');
    if (scope.failure) return scope.failure;
    if (access==='coordinator'&&(!scope.memberId||scope.staffRole!=='Academics'||scope.ownerId===scope.userId))
      return academicReply({error:'Calendar review requires a separate, active Academics account.'},403);
    const {state}=scope;
    if (operation.action!=='read') {
      if (publicationWriteAccess(operation.action)!==access)
        return academicReply({error:'Your role cannot perform this calendar action.'},403);
      if (operation.revision!==scope.revision)
        return academicReply({error:'The school changed. Refresh and review the calendar.'},409);
      const blocked=await tenantWriteCheck(workspaceId);
      if (blocked) return academicReply({error:blocked.error,code:blocked.code},blocked.status);
      if (operation.action==='save') {
        // The RPC also checks the published future calendar while holding the school lock.
        const invalid=publicationError(operation.values.calendar,yearCalendar(state.academic),state.campuses,null);
        if (invalid) return academicReply({error:invalid},400);
      }
    }
    const {data,error}=await scope.admin.rpc('academyos_academic_publications',{
      p_workspace:workspaceId,p_actor:scope.userId,p_member:scope.memberId??null,p_revision:scope.revision,
      p_action:operation.action,p_values:operation.values,
    });
    if (error) return failure(error);
    const {current,future,draft,revision,today,events,hasMore,allocations,canActivate}=data as CalendarResult;
    const response:PublicationData={
      current,future,draft,revision,today,events,hasMore,canActivate,timezone:academicTimezone(state),
      campuses:state.campuses.map(({id,name})=>({id,name})),
      classCount:state.classes?.length??0,gaps:publicationGaps(state,draft?.calendar??future??current,today,allocations),
    };
    return academicReply(response);
  } catch (error) {return failure(error);}
}

export async function GET(request:NextRequest) {
  const params=request.nextUrl.searchParams;
  try {
    return run(params.get('workspaceId'),params.get('access'),{action:'read',values:parsePublicationRead(params)});
  } catch (error) {return academicReply({error:error instanceof Error?error.message:'Check the history page.'},400);}
}

export async function POST(request:NextRequest) {
  if (!isSameOrigin(request)) return academicReply({error:'Invalid request origin.'},403);
  const body=await request.json().catch(()=>null);
  try {
    return run(body?.workspaceId,body?.access,parsePublicationWrite(body));
  } catch (error) {return academicReply({error:error instanceof Error?error.message:'Check the calendar request.'},400);}
}
