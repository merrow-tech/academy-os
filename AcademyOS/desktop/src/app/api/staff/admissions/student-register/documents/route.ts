import type {NextRequest} from 'next/server';
import {tenantWriteCheck} from '@/features/admin/server/tenant-access';
import {admissionDocumentKeys} from '@/features/admissions/lib/admissions';
import {documentByteLimit,documentExtensions,documentMime} from '@/features/people/lib/student-documents';
import {validIdentifierText} from '@/features/people/lib/student-identifiers';
import {routeFailure} from '@/server/http/failure';
import {academicReply} from '@/server/http/reply';
import {isSameOrigin} from '@/server/http/request-origin';
import {academicScope} from '@/server/tenancy/academic-scope';
import {validTaskDate} from '@/shared/lib/dates';
import {isUuid} from '@/shared/lib/ids';

const bucket='student-documents';
const rpc='academyos_student_document';
const invalid=()=>academicReply({error:'Check the student, document type and details.'},400);
function failure(error:unknown) {
  return routeFailure(error,[
    {code:'40001',status:409,db:'only'},
    {code:'23505',status:409,error:'This version already exists. Reload the documents.'},
    {code:'22023',status:400,db:'only'},
    {code:'42501',status:403,db:'only'},
  ],{missing:'Student documents are waiting for the school database update.',
    unreachable:'Student documents could not be reached. Please try again.'});
}

export async function GET(request:NextRequest) {
  const params=request.nextUrl.searchParams;
  const workspaceId=params.get('workspaceId');
  const studentId=params.get('studentId');
  const kind=params.get('kind');
  if (!isUuid(workspaceId) || !validIdentifierText(studentId,64) ||
      (kind!==null && !admissionDocumentKeys.some(key=>key===kind))) return invalid();
  try {
    const scope=await academicScope(workspaceId,'admissions');
    if (scope.failure) return scope.failure;
    const {data,error}=await scope.admin.rpc(rpc,{
      p_workspace:workspaceId,p_revision:scope.revision,p_actor:scope.userId,p_member:scope.memberId,
      p_student:studentId,p_action:kind?'history':'list',p_kind:kind,p_id:null,p_expected:null,p_values:{},
    });
    return error?failure(error):academicReply(data);
  } catch (error) {return failure(error)}
}

export async function POST(request:NextRequest) {
  if (!isSameOrigin(request)) return academicReply({error:'Invalid request origin.'},403);
  if (Number(request.headers.get('content-length'))>documentByteLimit+65536)
    return academicReply({error:'Choose a file up to 3 MB.'},413);
  const multipart=request.headers.get('content-type')?.startsWith('multipart/form-data');
  const body=await (multipart?request.formData().then(data=>Object.fromEntries(data)):request.json()).catch(()=>null);
  const {workspaceId,studentId,action,kind,id,expected=null,expiresOn=null,reason,file}=body??{};
  const upload=action==='upload';
  if (!isUuid(workspaceId) || !validIdentifierText(studentId,64) || !admissionDocumentKeys.includes(kind) ||
      !['upload','download','verify','reject','expiry'].includes(action) ||
      (upload ? !multipart || !(file instanceof File) : !isUuid(id)) ||
      (action!=='download' && !(upload && expected===null) && !isUuid(expected)) ||
      (action==='expiry' && body.expiresOn===undefined) ||
      (expiresOn!==null && (!validTaskDate(expiresOn) || expiresOn.startsWith('0000'))) ||
      (action==='reject' && (typeof reason!=='string' || !validIdentifierText(reason.trim(),300)))) return invalid();
  try {
    const scope=await academicScope(workspaceId,'admissions');
    if (scope.failure) return scope.failure;
    const documentId=upload?crypto.randomUUID():id.toLowerCase();
    const args={
      p_workspace:workspaceId,p_revision:scope.revision,p_actor:scope.userId,p_member:scope.memberId,
      p_student:studentId,p_action:action,p_kind:kind,p_id:documentId,p_expected:expected,
    };
    const storage=scope.admin.storage.from(bucket);
    const path=workspaceId.toLowerCase()+'/'+documentId;
    if (action==='download') {
      const {data,error}=await scope.admin.rpc(rpc,{...args,p_expected:null,p_values:{}});
      if (error) return failure(error);
      const download=await storage.download(path);
      if (download.error) return academicReply({error:'This file is unavailable. Please try again.'},502);
      const extension=documentExtensions[data.mime as keyof typeof documentExtensions];
      return new Response(download.data,{headers:{
        'Content-Type':data.mime,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',
        'Content-Disposition':'attachment; filename="'+kind+'-v'+data.version+'.'+extension+'"',
      }});
    }
    const blocked=await tenantWriteCheck(workspaceId);
    if (blocked) return academicReply({error:blocked.error,code:blocked.code},blocked.status);
    if (upload) {
      if (!file.size || file.size>documentByteLimit || !validIdentifierText(file.name.trim(),160))
        return academicReply({error:'Choose a non-empty file up to 3 MB with a name of 160 characters or fewer.'},400);
      const bytes=new Uint8Array(await file.arrayBuffer());
      const mime=documentMime(bytes);
      if (!mime || mime!==file.type) return academicReply({error:'Choose a PDF, JPEG or PNG file.'},400);
      const values={filename:file.name.trim(),mime,size:file.size,expiresOn};
      const check=await scope.admin.rpc(rpc,{...args,p_action:'prepare_upload',p_values:values});
      if (check.error) return failure(check.error);
      const stored=await storage.upload(path,bytes,{contentType:mime,upsert:false});
      if (stored.error) return academicReply({error:'The file could not be stored. Try again.'},502);
      // Recheck campus and revision after storage. Never delete a potentially committed
      // version on an ambiguous network failure.
      const {error}=await scope.admin.rpc(rpc,{...args,p_values:values});
      if (error) {
        if (['42501','40001','22023','23514','23505'].includes(error.code)) await storage.remove([path]);
        return failure(error);
      }
    } else {
      const values=action==='expiry'?{expiresOn}:action==='reject'?{reason:reason.trim()}:{};
      const {error}=await scope.admin.rpc(rpc,{...args,p_values:values});
      if (error) return failure(error);
    }
    return academicReply({saved:true});
  } catch (error) {return failure(error)}
}
