export const boardEndpoint='/api/workspace/board-profiles';
export type BoardAccess='owner'|'director';

export type BoardTemplate={
  name:string;
  maxMarks:number;
  theory:number;
  practical:number;
  internal:number;
};
export type BoardProfile={
  board:'CBSE'|'CISCE'|'State';
  stateBoard:string;
  passPercent:number;
  attendancePercent:number;
  languages:number;
  notes:string;
  templates:BoardTemplate[];
};
export type BoardVersion={
  version:number;
  profile:BoardProfile;
  approvedAt:string;
  approvedBy:string;
  submittedAt:string;
  submittedBy:string;
  restoredFrom:number|null;
};
export type BoardDraft={
  profile:BoardProfile;
  status:'draft'|'submitted'|'returned';
  updatedAt:string;
  updatedBy:string;
  restoredFrom:number|null;
  reason:string|null;
};
export type BoardEvent={
  action:string;
  at:string;
  actor:string;
  version:number|null;
  reason:string|null;
};
export type BoardData={
  revision:number;
  active:BoardVersion|null;
  pending:BoardDraft|null;
  events:BoardEvent[];
};
export type BoardHistory={versions:BoardVersion[];hasMore:boolean};
export type BoardRead=
  | {action:'read';values:Record<string,never>}
  | {action:'history';values:{before?:number}};
export type BoardWrite=
  | {action:'save';values:{revision:number;profile:BoardProfile}}
  | {action:'submit'|'discard'|'approve';values:{revision:number}}
  | {action:'restore';values:{revision:number;version:number}}
  | {action:'return';values:{revision:number;reason:string}};

export function isBoardAccess(value:unknown):value is BoardAccess {
  return value==='owner' || value==='director';
}

export function boardWriteAccess(action:BoardWrite['action']):BoardAccess {
  return action==='approve' || action==='return' ? 'director' : 'owner';
}

function record(value:unknown):value is Record<string,unknown> {
  return !!value && typeof value==='object' && !Array.isArray(value);
}

function integer(value:unknown,min:number,max:number):value is number {
  return typeof value==='number' && Number.isInteger(value) && value>=min && value<=max;
}

function boardText(value:unknown,min:number,max:number,error:string,multiline=false) {
  if (typeof value!=='string') throw new Error(error);
  const normalized=multiline ? value.replace(/\r\n?/g,'\n') : value.replace(/ +/g,' ');
  if (/[\x00-\x09\x0b-\x1f\x7f\ud800-\udfff]/u.test(normalized) || (!multiline && normalized.includes('\n')))
    throw new Error(error);
  // PostgreSQL counts Unicode code points. Bound the work before expanding non-BMP text.
  const text=normalized.trim();
  if (text.length>2*max || !integer([...text].length,min,max)) throw new Error(error);
  return text;
}

function parseProfile(value:unknown):BoardProfile {
  if (!record(value)) throw new Error('Check the board profile.');
  const {board,passPercent,attendancePercent,languages,templates}=value;
  if (board!=='CBSE' && board!=='CISCE' && board!=='State')
    throw new Error('Choose CBSE, CISCE or a state board.');
  if (board!=='State' && value.stateBoard!=='') throw new Error('Clear the state board name for '+board+'.');
  const stateBoard=board==='State'
    ? boardText(value.stateBoard,2,100,'Enter a state board name or code between 2 and 100 characters.') : '';
  if (!integer(passPercent,0,100)) throw new Error('Use a whole percentage from 0 to 100 for the pass mark.');
  if (!integer(attendancePercent,0,100)) throw new Error('Use a whole percentage from 0 to 100 for minimum attendance.');
  if (!integer(languages,0,5)) throw new Error('Enter a whole number of languages between 0 and 5.');
  const notes=boardText(value.notes,0,1000,'Use up to 1,000 characters for additional rules.',true);
  if (!Array.isArray(templates) || !integer(templates.length,1,12))
    throw new Error('Include between 1 and 12 assessment templates.');
  const names=new Set<string>();
  const rows:BoardTemplate[]=[];
  for (const row of templates) {
    if (!record(row)) throw new Error('Check the assessment templates.');
    const name=boardText(row.name,1,60,'Give each assessment template a name of up to 60 characters.');
    if (names.has(name.toLowerCase())) throw new Error('Give each assessment template a different name.');
    names.add(name.toLowerCase());
    const {maxMarks,theory,practical,internal}=row;
    if (!integer(maxMarks,1,1000)) throw new Error('Use a whole number from 1 to 1,000 for total marks in '+name+'.');
    if (!integer(theory,0,100) || !integer(practical,0,100) || !integer(internal,0,100) ||
      theory+practical+internal!==100)
      throw new Error('Use whole percentages for '+name+'. Theory, practical and internal must add up to 100%.');
    rows.push({name,maxMarks,theory,practical,internal});
  }
  return {board,stateBoard,passPercent,attendancePercent,languages,notes,templates:rows};
}

export function boardProfileError(profile:BoardProfile):string|null {
  try {parseProfile(profile);return null;}
  catch (error) {return error instanceof Error ? error.message : 'Check the board profile.';}
}

export function parseBoardRead(params:URLSearchParams):BoardRead {
  const history=params.get('history'),before=params.get('before');
  if (history===null && before===null) return {action:'read',values:{}};
  if (history!=='1' || (before!==null && (!/^[1-9]\d*$/.test(before) || !integer(Number(before),1,2147483647))))
    throw new Error('Choose a valid page of approved versions.');
  return {action:'history',values:before ? {before:Number(before)} : {}};
}

export function parseBoardWrite(body:unknown):BoardWrite {
  if (!record(body) || !record(body.values)) throw new Error('Check the board profile details.');
  const {action,values}=body;
  const {revision,version}=values;
  if (!integer(revision,0,2147483646)) throw new Error('Refresh the board profile before making changes.');
  switch (action) {
    case 'save':
      return {action,values:{revision,profile:parseProfile(values.profile)}};
    case 'submit':
    case 'discard':
    case 'approve':
      return {action,values:{revision}};
    case 'restore':
      if (!integer(version,1,2147483647)) throw new Error('Choose a previous approved version.');
      return {action,values:{revision,version}};
    case 'return': {
      const reason=boardText(values.reason,1,500,'Describe the changes needed in 1 to 500 characters.',true);
      return {action,values:{revision,reason}};
    }
    default:
      throw new Error('Choose a valid board profile action.');
  }
}
