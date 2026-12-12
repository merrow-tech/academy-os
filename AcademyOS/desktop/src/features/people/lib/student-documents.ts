import type {AdmissionDocument} from '@/features/admissions/lib/admissions';
import {studentRegisterPath} from './student-register';

export const studentDocumentPath=studentRegisterPath+'/documents';
export const documentByteLimit=3*1024*1024;
export const documentExtensions={'application/pdf':'pdf','image/jpeg':'jpg','image/png':'png'};

export type StudentDocument={
  id:string;
  revision:string;
  kind:AdmissionDocument;
  version:number;
  filename:string;
  size:number;
  uploadedAt:string;
  uploadedBy:string;
  expiresOn:string|null;
  status:'pending'|'verified'|'rejected';
  reviewedAt:string|null;
  reviewedBy:string|null;
  reason:string|null;
};
export type StudentDocumentsResult={today:string;records:StudentDocument[]};

export function documentExpiry(expiresOn:string|null,today:string) {
  if (!expiresOn) return null;
  const days=(Date.parse(expiresOn)-Date.parse(today))/86400000;
  return days<0?'Expired':days===0?'Expires today':days<=30?'Expires soon':null;
}

export function documentMime(bytes:Uint8Array) {
  const starts=(prefix:number[])=>prefix.every((byte,index)=>bytes[index]===byte);
  if (starts([0x25,0x50,0x44,0x46,0x2d])) return 'application/pdf';
  if (starts([0xff,0xd8,0xff])) return 'image/jpeg';
  if (starts([137,80,78,71,13,10,26,10])) return 'image/png';
  return null;
}
