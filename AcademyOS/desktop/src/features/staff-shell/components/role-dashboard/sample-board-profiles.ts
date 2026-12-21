import {boardWriteAccess,isBoardAccess,parseBoardRead,parseBoardWrite,
  type BoardAccess,type BoardData,type BoardDraft,type BoardEvent,type BoardHistory,
  type BoardProfile,type BoardVersion,type BoardWrite} from '@/features/school-setup/lib/board-profiles';
import {sampleDate,sampleStaff,sampleWorkspace} from './sample-school';

const sampleName=sampleStaff.find(person=>person.id==='admin')!.name;
const written={name:'Written assessment',maxMarks:100,theory:80,practical:0,internal:20};
const science={name:'Science with practical',maxMarks:100,theory:70,practical:20,internal:10};
const current:BoardProfile={board:'CBSE',stateBoard:'',passPercent:35,attendancePercent:75,
  languages:2,notes:'',templates:[written,science]};

function checkAccess(workspaceId:unknown,access:unknown):BoardAccess {
  if (workspaceId!==sampleWorkspace || !isBoardAccess(access)) throw new Error('Choose a valid school and role.');
  return access;
}

export function createSampleBoardProfiles() {
  const versions:BoardVersion[]=[];
  const events:BoardEvent[]=[];
  let pending:BoardDraft|null=null;
  let revision=0;
  let actors={owner:sampleName,director:'Ira Sen'};

  function apply(change:BoardWrite,at:string) {
    const {action,values}=change;
    if (values.revision!==revision) throw new Error('The board profile changed. Refresh and try again.');
    const actor=actors[boardWriteAccess(action)];
    const event:BoardEvent={action,at,actor,version:null,reason:null};
    const updated={updatedAt:at,updatedBy:actor};
    switch (action) {
      case 'save':
        if (pending?.status==='submitted') throw new Error('This profile is already under review.');
        pending={profile:values.profile,status:'draft',...updated,restoredFrom:pending?.restoredFrom??null,reason:null};
        break;
      case 'restore': {
        if (pending) throw new Error('Finish or discard the current draft before restoring a version.');
        const source=versions.find(item=>item.version===values.version);
        if (!source || source===versions[0]) throw new Error('Choose a previous approved version.');
        pending={profile:structuredClone(source.profile),status:'draft',...updated,restoredFrom:source.version,reason:null};
        event.version=source.version;
        break;
      }
      case 'submit':
        if (pending?.status!=='draft') throw new Error('Save a draft before submitting it for review.');
        pending={...pending,status:'submitted',...updated};
        break;
      case 'discard':
        if (!pending || pending.status==='submitted') throw new Error('Choose a draft to discard.');
        pending=null;
        break;
      case 'return':
        if (pending?.status!=='submitted') throw new Error('There is no profile waiting for review.');
        pending={...pending,status:'returned',...updated,reason:values.reason};
        event.reason=values.reason;
        break;
      case 'approve':
        if (pending?.status!=='submitted') throw new Error('There is no profile waiting for review.');
        event.version=versions.length+1;
        versions.unshift({version:event.version,profile:pending.profile,restoredFrom:pending.restoredFrom,
          approvedAt:at,approvedBy:actor,submittedAt:pending.updatedAt,submittedBy:pending.updatedBy});
        pending=null;
        break;
    }
    revision++;
    events.unshift(event);
  }

  // Each walkthrough has its own store. Only the Director walkthrough starts with work to review.
  function seed(access:BoardAccess) {
    if (revision) return;
    if (access==='director') actors={owner:'Ira Sen',director:sampleName};
    function example(profile:BoardProfile,day:string,approve:boolean) {
      apply({action:'save',values:{revision,profile}},day+'T03:00:00Z');
      apply({action:'submit',values:{revision}},day+'T03:15:00Z');
      if (approve) apply({action:'approve',values:{revision}},day+'T04:00:00Z');
    }
    example({...current,passPercent:33,templates:[written]},'2026-06-01',true);
    example(current,'2026-10-01',true);
    if (access==='director')
      example({...current,templates:[written,{...science,theory:60,practical:30}]},sampleDate,false);
  }

  function snapshot(access:BoardAccess):BoardData {
    const visible=access==='owner' ? events :
      events.filter(item=>item.action==='submit' || item.action==='approve' || item.action==='return');
    return structuredClone({revision,active:versions[0]??null,events:visible.slice(0,10),
      pending:access==='owner' || pending?.status==='submitted' ? pending : null});
  }

  function read(params:URLSearchParams):BoardData|BoardHistory {
    const access=checkAccess(params.get('workspaceId'),params.get('access'));
    const query=parseBoardRead(params);
    seed(access);
    if (query.action==='read') return snapshot(access);
    const {before}=query.values;
    const page=versions.filter(item=>before===undefined || item.version<before);
    return structuredClone({versions:page.slice(0,10),hasMore:page.length>10});
  }

  function write(body:unknown):BoardData {
    if (!body || typeof body!=='object' || !('workspaceId' in body) || !('access' in body))
      throw new Error('Choose a valid school and role.');
    const access=checkAccess(body.workspaceId,body.access);
    const change=parseBoardWrite(body);
    if (boardWriteAccess(change.action)!==access) throw new Error('Your role cannot perform this board profile action.');
    seed('owner');
    apply(change,new Date(Date.parse(sampleDate+'T04:00:00Z')+revision*1000).toISOString());
    return snapshot(access);
  }

  return {read,write};
}
