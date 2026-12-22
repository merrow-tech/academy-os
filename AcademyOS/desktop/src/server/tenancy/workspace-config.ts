import 'server-only';
import {adminSupabase} from '@/server/supabase/admin';

// In-process cache of school configurations, keyed by the stored content hash (academyos_workspaces.configuration_hash,
// computed by Postgres on every write). Callers read the small hash with their membership query and only download
// the configuration when it changed. Every caller gets its own deep copy, so request code may mutate it freely.
// Authorisation is unchanged: the cache is only consulted for schools the membership query already returned.

type ConfigurationRow = {
  id:string;revision:number;configuration_hash?:string|null;configuration?:unknown;
  teacher_allocations_due_at?:string|null;
};

export async function readConfigurationFields<T extends {error:{code:string;message:string}|null}>(
  query:(field:'teacher_allocations_due_at,configuration_hash'|'teacher_allocations_due_at,configuration')=>PromiseLike<T>,
) {
  const result = await query('teacher_allocations_due_at,configuration_hash');
  const {error} = result;
  if (error && (error.code==='42703' || error.code==='PGRST204') && /\bconfiguration_hash\b/.test(error.message)) {
    return query('teacher_allocations_due_at,configuration');
  }
  return result;
}

// Cron normally handles school midnight. If a request arrives first, apply
// the handover before authorizing any staff or family access from the cache.
export async function refreshDueAllocations(row:Pick<ConfigurationRow,'id'|'teacher_allocations_due_at'>) {
  if (!row.teacher_allocations_due_at || Date.parse(row.teacher_allocations_due_at)>Date.now()) return false;
  const {error}=await adminSupabase().rpc('academyos_refresh_teacher_allocations',{p_workspace:row.id});
  if (error) throw error;
  // Re-read even if another request already performed the update.
  return true;
}

type Entry = {hash:string;configuration:unknown;revision:number};
const entries = new Map<string,Entry>();
const maxEntries = 64;

function remember(id:string,entry:Entry) {
  entries.delete(id);
  entries.set(id,entry);
  while (entries.size>maxEntries) entries.delete(entries.keys().next().value as string);
}

/**
 * Adds `configuration` to rows that carry `id`, `revision` and `configuration_hash`. A row that changed between the
 * membership read and the download gets the downloaded (newer) configuration together with its matching revision.
 */
export async function withConfigurations<T extends ConfigurationRow>(rows:readonly T[]) {
  const due = new Set<string>();
  for (const row of rows) {
    if (row.teacher_allocations_due_at && !due.has(row.id) && await refreshDueAllocations(row)) due.add(row.id);
  }
  const missing = [...new Set(rows.filter(row=>{
    if (due.has(row.id)) return true;
    if (row.configuration !== undefined) return false;
    const hit = entries.get(row.id);
    return !row.configuration_hash || !hit || hit.hash!==row.configuration_hash;
  }).map(row=>row.id))];
  if (missing.length) {
    const {data,error} = await adminSupabase().from('academyos_workspaces')
      .select('id,configuration,configuration_hash,revision').in('id',missing);
    if (error) throw error;
    for (const id of missing) entries.delete(id);
    for (const row of data ?? []) remember(row.id as string,{hash:row.configuration_hash as string,configuration:row.configuration,revision:row.revision as number});
  }
  return rows.flatMap<T & {configuration:unknown}>(row=>{
    if (!due.has(row.id) && row.configuration !== undefined) return [{...row,configuration:row.configuration}];
    const entry = entries.get(row.id);
    if (!entry) return [];
    const refreshed = due.has(row.id)||entry.hash!==row.configuration_hash;
    return [{...row,configuration:structuredClone(entry.configuration),revision:refreshed?entry.revision:row.revision,
      configuration_hash:entry.hash}];
  });
}

export async function withConfiguration<T extends ConfigurationRow>(row:T) {
  return (await withConfigurations([row]))[0] ?? null;
}
