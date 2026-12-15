import {studentRegisterPath,type StudentRegisterRow} from './student-register';

export const correctionsPath=studentRegisterPath+'/corrections';
export type StudentIdentity=StudentRegisterRow & {birthDate:string|null};
export type CorrectionRequest={
  id:string;kind:'correct'|'merge';status:'pending'|'approved'|'declined';
  before:StudentIdentity;after:StudentIdentity;duplicate:StudentIdentity|null;
  linked?:{documents:number;identifiers:number;siblings:number}|null;
  reason:string;requestedAt:string;requestedBy:string;canReview:boolean;
  reviewedAt:string|null;reviewedBy:string|null;comment:string|null;
};
export type Corrections={
  revision:number;timezone:string;student:StudentIdentity|null;requests:CorrectionRequest[];
};
export type CorrectionAction=
 | {action:'correct';studentId:string;name:string;admissionNo:string;birthDate:string|null;reason:string}
 | {action:'merge';studentId:string;duplicateId:string;reason:string}
 | {action:'approve'|'decline';requestId:string;comment:string};
