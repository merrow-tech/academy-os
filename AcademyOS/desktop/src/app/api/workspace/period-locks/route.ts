import {cookies} from 'next/headers';
import type {NextRequest} from 'next/server';
import {academicToday} from '@/features/academics/lib/academic-timetable';
import {tenantWriteCheck} from '@/features/admin/server/tenant-access';
import {historySize, lockActionError, normalizeReason, validReopenReason, type PeriodEvent} from '@/features/school-setup/lib/academic-locks';
import {academicReply} from '@/server/http/reply';
import {isSameOrigin} from '@/server/http/request-origin';
import {academicScope} from '@/server/tenancy/academic-scope';
import {isUuid} from '@/shared/lib/ids';

const stale = () => academicReply({error:'The school year changed. Reload Academic year and try again.'},409);
async function owner(workspaceId:string) {
  if ((await cookies()).get('academyos-workspace')?.value !== workspaceId)
    return {failure:academicReply({error:'Select this school before managing its academic periods.'},403)};
  return academicScope(workspaceId,'owner');
}

function failure(error:unknown) {
  const {code,message} = (error ?? {}) as {code?:string;message?:string};
  if (code==='42501') return academicReply({error:'School Admin access is required.'},403);
  if (code==='40001') return stale();
  if (code==='22023') return academicReply({error:message || 'Check the period and reason.'},400);
  if (code==='42P01' || code==='PGRST202' || code==='PGRST205')
    return academicReply({error:'Academic period locking is awaiting the school database update.'},503);
  return academicReply({error:'Could not confirm the period status. Refresh and try again.'},503);
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const workspaceId = params.get('workspaceId');
  const before = params.get('before');
  if (!isUuid(workspaceId) || (before!==null && (!/^[1-9]\d*$/.test(before) || !Number.isSafeInteger(Number(before)))))
    return academicReply({error:'Check the school and history page.'},400);
  try {
    const scope = await owner(workspaceId);
    if (scope.failure) return scope.failure;
    let query = scope.admin.from('academyos_academic_period_events')
      .select('id,period_kind,action,actor_name,recorded_at,reason,before_entry,after_entry')
      .eq('workspace_id',workspaceId).order('id',{ascending:false}).limit(historySize+1);
    if (before) query = query.lt('id',Number(before));
    const {data,error} = await query;
    if (error) return failure(error);
    const events: PeriodEvent[] = (data ?? []).slice(0,historySize).map(row=>({
      id:Number(row.id),kind:row.period_kind,action:row.action,
      actor:row.actor_name,recordedAt:row.recorded_at,reason:row.reason,
      before:row.before_entry,after:row.after_entry,
    }));
    return academicReply({events,next:(data?.length ?? 0)>historySize ? events[historySize-1].id : null});
  } catch (error) { return failure(error); }
}

export async function POST(request: NextRequest) {
  if (!isSameOrigin(request)) return academicReply({error:'Invalid request origin.'},403);
  const body = await request.json().catch(()=>null);
  if (!isUuid(body?.workspaceId) || !Number.isSafeInteger(body.revision) || body.revision<0 ||
      (body.kind!=='term' && body.kind!=='assessment') || (body.action!=='lock' && body.action!=='reopen') ||
      typeof body.id!=='string' || !body.id.trim() || body.id.length>64 ||
      (body.action==='lock' && body.reason!=null))
    return academicReply({error:'Choose a saved term or assessment period and a valid action.'},400);
  const {workspaceId,revision,kind,id,action} = body;
  if (action==='reopen' && !validReopenReason(body.reason))
    return academicReply({error:'Give a reason for reopening in 5 to 500 characters.'},400);
  const reason = action==='reopen' ? normalizeReason(body.reason) : null;
  try {
    const scope = await owner(workspaceId);
    if (scope.failure) return scope.failure;
    if (scope.revision!==revision) return stale();
    const blocked = await tenantWriteCheck(workspaceId);
    if (blocked) return academicReply({error:blocked.error,code:blocked.code},blocked.status);
    const issue = lockActionError(scope.state.academic,academicToday(scope.state),kind,id,action,reason ?? undefined);
    if (issue) return academicReply({error:issue},409);
    const {data,error} = await scope.admin.rpc('academyos_change_period_lock',{
      p_workspace:workspaceId,p_owner:scope.userId,p_revision:revision,p_kind:kind,p_id:id,p_action:action,p_reason:reason,
    });
    if (error) return failure(error);
    if (data?.revision!==revision+1) return stale();
    return academicReply({revision:data.revision});
  } catch (error) { return failure(error); }
}
