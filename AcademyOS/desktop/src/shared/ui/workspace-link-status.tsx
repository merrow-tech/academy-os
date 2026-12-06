'use client';

import {useLinkStatus} from 'next/link';

export function WorkspaceLinkStatus() {
  const {pending} = useLinkStatus();
  return <span aria-hidden="true" hidden data-workspace-link-pending={pending || undefined}/>;
}
