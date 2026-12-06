import type {NextRequest} from 'next/server';
import {accountProfileLimits, type AccountProfileUpdate} from '@/features/account/lib/profile';
import {readAccountProfile} from '@/features/account/server/profile';
import {teacherPhotoBucket, teacherPhotoExtensions, teacherPhotoLimit, teacherPhotoPath} from '@/features/teacher/lib/profile-photo';
import {academicReply} from '@/server/http/reply';
import {isSameOrigin} from '@/server/http/request-origin';
import {adminSupabase} from '@/server/supabase/admin';
import {serverSupabase} from '@/server/supabase/server';

const emailPattern = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

function parseProfile(value: unknown): AccountProfileUpdate | string {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'Check your profile details and try again.';
  const input = value as Record<string, unknown>;
  if ('email' in input) return 'Your sign-in email is managed with your account.';
  if (typeof input.name !== 'string' || !input.name.trim() || input.name.trim().length > accountProfileLimits.name) {
    return 'Enter a name between 1 and 100 characters.';
  }
  if (typeof input.phone !== 'string' || input.phone.trim().length > accountProfileLimits.phone) {
    return 'Enter a phone number up to 32 characters.';
  }
  if (typeof input.bio !== 'string' || input.bio.trim().length > accountProfileLimits.bio) {
    return 'Keep your bio to 500 characters or fewer.';
  }
  if (input.contactEmail !== undefined && (typeof input.contactEmail !== 'string' ||
    input.contactEmail.trim().length > accountProfileLimits.contactEmail ||
    (input.contactEmail.trim() && !emailPattern.test(input.contactEmail.trim())))) {
    return 'Enter a valid contact email or leave it blank.';
  }
  if (input.photoPath !== undefined && input.photoPath !== null && typeof input.photoPath !== 'string') {
    return 'Choose a valid profile photo.';
  }
  return {
    name: input.name.trim(),
    phone: input.phone.trim(),
    bio: input.bio.trim(),
    contactEmail: typeof input.contactEmail === 'string' ? input.contactEmail.trim() : undefined,
    photoPath: input.photoPath,
  };
}

export async function GET() {
  try {
    const client = await serverSupabase();
    const {data: {user}, error} = await client.auth.getUser();
    if (error || !user?.email_confirmed_at) return academicReply({error: 'Sign in with a verified email to view your profile.'}, 401);
    return academicReply({profile: await readAccountProfile(user)});
  } catch {
    return academicReply({error: 'Your profile is temporarily unavailable. Try again.'}, 503);
  }
}

export async function PATCH(request: NextRequest) {
  if (!isSameOrigin(request)) return academicReply({error: 'Invalid request origin.'}, 403);
  try {
    const client = await serverSupabase();
    const {data: {user}, error: authError} = await client.auth.getUser();
    if (authError || !user?.email_confirmed_at) {
      return academicReply({error: 'Sign in with a verified email to edit your profile.'}, 401);
    }
    const text = await request.text();
    if (text.length > 4096) return academicReply({error: 'Your profile details are too long.'}, 413);
    let input: unknown;
    try { input = JSON.parse(text); }
    catch { return academicReply({error: 'Check your profile details and try again.'}, 400); }
    const update = parseProfile(input);
    if (typeof update === 'string') return academicReply({error: update}, 400);

    const currentPhoto = teacherPhotoPath(user.user_metadata.teacher_photo_path, user.id);
    const photoPath = typeof update.photoPath === 'string' ? teacherPhotoPath(update.photoPath, user.id) : update.photoPath;
    if (photoPath === '') return academicReply({error: 'Choose a valid profile photo.'}, 400);
    if (photoPath && photoPath !== currentPhoto) {
      const {data, error} = await adminSupabase().storage.from(teacherPhotoBucket).info(photoPath);
      if (error || !data || !data.size || data.size > teacherPhotoLimit ||
        !data.contentType || !Object.hasOwn(teacherPhotoExtensions, data.contentType)) {
        return academicReply({error: 'Your photo upload could not be verified. Choose the image and try again.'}, 400);
      }
    }
    const {data, error} = await client.auth.updateUser({
      data: {
        // The school directory already reads these display-name and photo keys.
        teacher_profile_name: update.name,
        contact_phone: update.phone,
        bio: update.bio,
        ...(update.contactEmail !== undefined ? {contact_email: update.contactEmail} : {}),
        ...(photoPath !== undefined ? {teacher_photo_path: photoPath ?? ''} : {}),
      },
    });
    if (error || !data.user) return academicReply({error: 'Your profile could not be saved. Try again.'}, 503);

    if (currentPhoto && photoPath !== undefined && currentPhoto !== photoPath) {
      // The new profile is already saved, so a storage failure cannot undo it.
      try { await adminSupabase().storage.from(teacherPhotoBucket).remove([currentPhoto]); }
      catch { /* The unused object remains private. */ }
    }
    return academicReply({profile: await readAccountProfile(data.user)});
  } catch {
    return academicReply({error: 'Your profile could not be saved. Try again.'}, 503);
  }
}
