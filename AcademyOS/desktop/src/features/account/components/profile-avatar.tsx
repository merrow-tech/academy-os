'use client';

import {nameInitials} from '@/shared/lib/initials';

export type ProfileIdentity = {name: string; photoUrl?: string};

export function ProfileAvatar({name, photoUrl}: ProfileIdentity) {
  return <>
    {nameInitials(name, {separator: /[\s@.]+/}) || '·'}
    {photoUrl && <img key={photoUrl} src={photoUrl} alt="" referrerPolicy="no-referrer"
      onError={event => { event.currentTarget.hidden = true; }}/>}
  </>;
}
