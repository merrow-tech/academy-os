import type {NextRequest} from 'next/server';
import {adminSupabase} from '@/server/supabase/admin';
import {serverSupabase} from '@/server/supabase/server';
import {teacherPhotoBucket,teacherPhotoExtensions,teacherPhotoPath} from '@/features/teacher/lib/profile-photo';
import {academicReply} from '@/server/http/reply';
import {isSameOrigin} from '@/server/http/request-origin';


async function changePhoto(request:NextRequest){
 if(!isSameOrigin(request))return academicReply({error:'Invalid request origin.'},403);
 try{
  const client=await serverSupabase();
  const {data:{user},error}=await client.auth.getUser();
  if(error||!user?.email_confirmed_at)return academicReply({error:'Sign in with a verified email to change your profile photo.'},401);
  const body=await request.json().catch(()=>null);
  const storage=adminSupabase().storage.from(teacherPhotoBucket);
  if(request.method==='DELETE'){
   const path=teacherPhotoPath(body?.path,user.id);
   if(!path||path===user.user_metadata.teacher_photo_path)return academicReply({error:'This photo cannot be removed.'},400);
   const {error:removeError}=await storage.remove([path]);
   return removeError?academicReply({error:'The previous photo could not be removed.'},503):academicReply({ok:true});
  }

  const type=body?.type;
  if(typeof type!=='string'||!Object.hasOwn(teacherPhotoExtensions,type))return academicReply({error:'Choose a JPG, PNG or WebP photo.'},400);
  const path=user.id+'/'+crypto.randomUUID()+'.'+teacherPhotoExtensions[type];
  const {data,error:signingError}=await storage.createSignedUploadUrl(path);
  if(signingError||!data)return academicReply({error:'Profile photo storage is unavailable. Contact your administrator if this continues.'},503);
  return academicReply({path,token:data.token});
 }catch{
  return academicReply({error:'Unable to connect to profile photo storage. Try again.'},503);
 }
}

export const POST=changePhoto;
export const DELETE=changePhoto;
