import 'server-only';
import type {User} from '@supabase/supabase-js';
import {accountProfileLimits, type AccountProfileData} from '@/features/account/lib/profile';
import {clerkAccountMode} from '@/features/account/server/clerk-account';
import {teacherPhotoBucket, teacherPhotoPath} from '@/features/teacher/lib/profile-photo';
import {adminSupabase} from '@/server/supabase/admin';

const signedPhotos = new Map<string, {url: string; expiresAt: number}>();

function metadataText(value: unknown, limit: number) {
  return typeof value === 'string' ? value.trim().slice(0, limit) : '';
}

export function profileName(user: User) {
  return metadataText(user.user_metadata.teacher_profile_name, accountProfileLimits.name);
}

export async function accountProfilePhoto(user: User) {
  const metadata = user.user_metadata;
  if (metadata.teacher_photo_path === undefined) {
    const providerPhoto = metadata.avatar_url ?? metadata.picture;
    return typeof providerPhoto === 'string' && providerPhoto.startsWith('https://') ? providerPhoto : undefined;
  }
  const path = teacherPhotoPath(metadata.teacher_photo_path, user.id);
  if (!path) return undefined;
  const cached = signedPhotos.get(path);
  const now = Date.now();
  if (cached && cached.expiresAt > now) return cached.url;
  if (cached) signedPhotos.delete(path);

  // A storage interruption should not prevent viewing or editing the other profile fields.
  try {
    const {data} = await adminSupabase().storage.from(teacherPhotoBucket).createSignedUrl(path, 3600);
    if (!data?.signedUrl) return undefined;
    const oldest = signedPhotos.keys().next().value;
    if (signedPhotos.size >= 1000 && oldest !== undefined) signedPhotos.delete(oldest);
    signedPhotos.set(path, {url: data.signedUrl, expiresAt: now + 45 * 60_000});
    return data.signedUrl;
  } catch { return undefined; }
}

export async function readAccountProfile(user: User): Promise<AccountProfileData> {
  const metadata = user.user_metadata;
  const emailIdentity = user.app_metadata.provider === 'email' ||
    (Array.isArray(user.app_metadata.providers) && user.app_metadata.providers.includes('email')) ||
    user.identities?.some(identity => identity.provider === 'email');

  return {
    name: profileName(user),
    email: user.email ?? '',
    contactEmail: metadataText(metadata.contact_email, accountProfileLimits.contactEmail),
    phone: metadataText(metadata.contact_phone, accountProfileLimits.phone),
    bio: metadataText(metadata.bio, accountProfileLimits.bio),
    pendingEmail: user.new_email ?? '',
    photoPath: teacherPhotoPath(metadata.teacher_photo_path, user.id),
    photoUrl: await accountProfilePhoto(user),
    canResetPassword: Boolean(user.email && emailIdentity && !user.app_metadata.academyos_clerk_user_id && clerkAccountMode() !== 'connected'),
  };
}
