'use client';

import {createContext,useContext,type ReactNode} from 'react';
import {RecordDate,RecordTime} from './record-facts';

const SchoolZone=createContext<string|undefined>(undefined);

export function SchoolTimeProvider({timezone,children}:{timezone:string;children:ReactNode}) {
  return <SchoolZone.Provider value={timezone}>{children}</SchoolZone.Provider>;
}

/** School records can have just a calendar date. Never invent a midnight event. */
export function SchoolTimestamp({at}:{at:string}) {
  const zone=useContext(SchoolZone);
  if(!at || !Number.isFinite(Date.parse(at)))return <>Time not recorded</>;
  if(/^\d{4}-\d{2}-\d{2}$/.test(at))return <RecordDate day={at}/>;
  return <><RecordTime at={at} timezone={zone||'UTC'}/>{zone?' school time':' UTC'}</>;
}
