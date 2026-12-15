import {studentRegisterPath} from './student-register';

export const transferPath = studentRegisterPath+'/transfers';
export const transferReasonLimit = 300;

export type Placement = {
  id:string; campusId:string; campus:string; name:string; grade:string; year:string;
};

export type Transfer = {
  id:string; mergedFrom?:string|null; source:Placement; destination:Placement; effectiveOn:string; reason:string;
  requestedBy:string; requestedAt:string; appliedAt:string|null;
  cancelledAt:string|null; cancelledBy:string|null;
};

export type EnrolmentHistory = {
  today:string; yearStart:string|null; yearEnd:string|null; current:Placement|null; rte:boolean;
  placements:(Placement & {mergedFrom?:string|null;startsOn:string|null;endsOn:string|null})[];
  destinations:(Placement & {available:number; capacity:number|null})[];
  history:Transfer[]; pending:boolean; revision:number;
};
