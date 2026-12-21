import type {NextRequest} from 'next/server';
import {verifiedAccountEmail} from '@/features/account/server/account-onboarding';
import {tenantWriteCheck} from '@/features/admin/server/tenant-access';
import {familyEmail} from '@/features/family-portal/lib/family-portals';
import {routeFailure} from '@/server/http/failure';
import {academicReply} from '@/server/http/reply';
import {isSameOrigin} from '@/server/http/request-origin';
import {adminSupabase} from '@/server/supabase/admin';
import {serverSupabase} from '@/server/supabase/server';
import {isUuid} from '@/shared/lib/ids';

type Change = {action: 'opt_in' | 'withdraw'; link: string; revision: number};

async function preferences(change?: Change, availability = false) {
  try {
    const {data: {user}, error} = await (await serverSupabase()).auth.getUser();
    const email = familyEmail(verifiedAccountEmail(user));
    if (error || !user || !email) return academicReply({error: 'Sign in with a verified email to manage alumni invitations.'}, 401);

    const admin = adminSupabase();
    // Joining is a school write. An existing preference belongs to the account,
    // so a closed portal or revoked school membership cannot block withdrawal.
    if (change?.action === 'opt_in') {
      const {data: link, error: lookupError} = await admin.from('academyos_visible_family_links')
        .select('workspace_id').eq('id', change.link).eq('user_id', user.id).eq('email', email)
        .eq('role', 'student').is('revoked_at', null).not('accepted_at', 'is', null).maybeSingle();
      if (lookupError) throw lookupError;
      if (!link) return academicReply({error: 'Sign in with the graduate account linked to this school.'}, 403);
      const block = await tenantWriteCheck(link.workspace_id);
      if (block) return academicReply({error: block.error, code: block.code}, block.status);
    }

    const {data, error: rpcError} = await admin.rpc('academyos_alumni_consent', {
      p_actor: user.id, p_email: email, p_action: change?.action ?? (availability ? 'available' : 'read'),
      p_link: change?.link ?? null, p_expected: change?.revision ?? null,
    });
    if (rpcError) throw rpcError;
    return academicReply(data);
  } catch (error) {
    return routeFailure(error, [
      {code: '42501', status: 403, error: 'This choice is unavailable for your account. Check your school link.'},
      {code: '40001', status: 409, error: 'Your choice changed in another window. Reload your preferences and try again.'},
      {code: '23505', status: 409, error: 'Your email could not be linked. Please contact the school office.'},
      {code: ['22023', '23514'], status: 400, error: 'Check your graduate details with the school office.'},
    ], {
      missing: 'Alumni preferences will be available after the school database update.',
      unreachable: 'Your alumni preferences could not be reached. Try again shortly.',
    });
  }
}

export function GET(request: NextRequest) {
  return preferences(undefined, request.nextUrl.searchParams.get('availability') === '1');
}

export async function POST(request: NextRequest) {
  if (!isSameOrigin(request)) return academicReply({error: 'Invalid request origin.'}, 403);
  const body = await request.json().catch(() => null);
  const {action, link, revision} = body ?? {};
  if ((action !== 'opt_in' && action !== 'withdraw') || !isUuid(link) ||
      !Number.isInteger(revision) || revision < 0 || revision > 2147483646 || Object.keys(body).length !== 3) {
    return academicReply({error: 'Choose a valid alumni preference.'}, 400);
  }
  return preferences({action, link, revision});
}
