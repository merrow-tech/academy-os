export const accountProfileLimits = {name: 100, phone: 32, contactEmail: 254, bio: 500} as const;

export type AccountProfileData = {
  name: string;
  email: string;
  contactEmail: string;
  phone: string;
  bio: string;
  pendingEmail: string;
  photoPath: string;
  photoUrl?: string;
  canResetPassword: boolean;
};

export type AccountProfileUpdate = Pick<AccountProfileData, 'name' | 'phone' | 'bio'> & {
  contactEmail?: string;
  photoPath?: string | null;
};
