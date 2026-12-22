import {
  parsePublicationRead,parsePublicationWrite,publicationError,publicationGaps,publicationWriteAccess,yearCalendar,
  type PublicationAccess,type PublicationData,type PublicationDraft,type PublicationEvent,type YearCalendar,
} from '@/features/school-setup/lib/academic-publications';
import {campusWorkingDay} from '@/features/school-setup/lib/academic-periods';
import {sampleDate as today,sampleWorkspace} from './sample-school';
import type {createSampleTeacherAllocations} from './sample-teacher-allocations';

function checkAccess(workspaceId:unknown,access:unknown):PublicationAccess {
  if (workspaceId!==sampleWorkspace || (access!=='owner'&&access!=='coordinator'))
    throw new Error('Choose a valid school and role.');
  return access;
}

/** Each preview gets its own calendar, sharing only its local roster and effective teaching assignments. */
export function createSampleAcademicPublications(
  teachers:ReturnType<typeof createSampleTeacherAllocations>,periods:()=>{date:string;classId:string}[],
) {
  let future:YearCalendar|null=null;
  let draft:PublicationDraft|null=null;
  let source:YearCalendar|null=null;
  const history:PublicationEvent[]=[];
  let actors={owner:'Riya Shah',coordinator:'Dev Kapoor'};

  function publishedCalendar() {
    return yearCalendar(teachers.forCalendar().school.academic);
  }

  // A short break between years can leave both calendars visible in one month.
  function calendarsFor(month:string) {
    const current=publishedCalendar();
    const overlaps=(year:YearCalendar)=>year.start.slice(0,7)<=month&&month<=year.end.slice(0,7);
    if (!future||!overlaps(future)) return [current];
    return overlaps(current)?[current,structuredClone(future)]:[structuredClone(future)];
  }

  function record(action:PublicationEvent['action'],actor:string,calendar:YearCalendar,comment:string|null=null) {
    const id=history.length+1;
    const at=history.length?new Date(Date.parse(today+'T04:00:00Z')+id*1000).toISOString():calendar.start+'T03:00:00Z';
    history.unshift({id,at,actor,action,calendar:structuredClone(calendar),comment});
    return id;
  }

  function seed(access:PublicationAccess) {
    if (history.length) return;
    const current=publishedCalendar();
    record('published','School register',current);
    if (access==='coordinator') {
      actors={owner:'Dev Kapoor',coordinator:'Riya Shah'};
      const calendar={...current,
        holidays:[...current.holidays,{id:'winter',name:'Winter closure',date:'2026-12-23'}],
        campusExceptions:[...(current.campusExceptions??[]),{
          id:'repairs',name:'Building repairs',date:'2026-12-22',campusId:'c2',kind:'holiday' as const,
        }],
      };
      record('saved',actors.owner,calendar);
      const version=record('submitted',actors.owner,calendar);
      source=current;
      draft={version,status:'submitted',calendar,base:current,comment:null,stale:false};
    }
  }

  function snapshot(access:PublicationAccess,before?:number):PublicationData {
    const {school,allocations,revision}=teachers.forCalendar();
    const current=yearCalendar(school.academic);
    const stale=JSON.stringify(current)!==JSON.stringify(source) ||
      !!draft?.calendar.campusExceptions?.some(item=>!school.campuses.some(campus=>campus.id===item.campusId));
    const visible=draft&&(access==='owner'||draft.status!=='draft')?{...draft,stale}:null;
    const rows=history.filter(event=>(before===undefined||event.id<before)&&
      (access==='owner'||(event.action!=='saved'&&event.action!=='discarded')));
    return structuredClone({
      today,revision,current,future,draft:visible,events:rows.slice(0,20),hasMore:rows.length>20,
      canActivate:false,timezone:school.school.timezone,campuses:school.campuses.map(({id,name})=>({id,name})),
      classCount:school.classes?.length??0,gaps:publicationGaps(school,visible?.calendar??future??current,today,allocations),
    });
  }

  function read(params:URLSearchParams) {
    const access=checkAccess(params.get('workspaceId'),params.get('access'));
    const {before}=parsePublicationRead(params);
    seed(access);
    return snapshot(access,before);
  }

  function write(body:Record<string,unknown>) {
    const access=checkAccess(body.workspaceId,body.access);
    const change=parsePublicationWrite(body);
    if (publicationWriteAccess(change.action)!==access) throw new Error('Your role cannot perform this calendar action.');
    seed(access);
    const {current,revision,draft:visible,campuses}=snapshot(access);
    const actor=actors[access];
    const {action,values}=change;
    if (change.revision!==revision || values.version!==(visible?.version??0))
      throw new Error('The calendar changed. Refresh and try again.');
    if (action==='activate') throw new Error('Use student rollover for this school.');
    if (action==='discard'&&draft) {
      record('discarded',actor,draft.calendar);
      draft=null;
    } else if (visible?.stale) {
      throw new Error('The academic year changed. Discard this draft and start again.');
    } else if (action==='save') {
      if (draft&&draft.status!=='draft') throw new Error('Only a draft can be edited.');
      const calendar=structuredClone(values.calendar);
      const error=publicationError(calendar,current,campuses,future);
      if (error) throw new Error(error);
      source=current;
      const base=calendar.start>current.end&&future?future:current;
      draft={version:record('saved',actor,calendar),status:'draft',calendar,base,comment:null,stale:false};
    } else {
      if (!draft||!visible) throw new Error('No calendar is available for this action.');
      const {calendar}=draft;
      const error=publicationError(calendar,current,campuses,future);
      if (error&&action!=='return') throw new Error(error);
      if (action==='submit'&&draft.status==='draft'&&!draft.comment) {
        draft={...draft,status:'submitted',version:record('submitted',actor,calendar)};
      } else if ((action==='return'||action==='approve')&&draft.status==='submitted') {
        const comment=values.comment??null;
        const approved=action==='approve';
        draft={...draft,status:approved?'approved':'draft',comment,
          version:record(approved?'approved':'returned',actor,calendar,comment)};
      } else if (action==='publish'&&draft.status==='approved') {
        const {school}=teachers.forCalendar();
        const academic={...school.academic,...calendar};
        if (periods().some(({date,classId})=>{
          if (date<calendar.start||date>calendar.end) return false;
          const group=school.classes?.find(item=>item.id===classId);
          return group&&!campusWorkingDay(academic,group.campusId,date);
        })) throw new Error('Move or remove scheduled classes on the affected campus before making this a day off.');
        if (calendar.start>current.end) {
          future=calendar;
          teachers.calendarPublished();
        } else teachers.calendarPublished(academic);
        record('published',actor,calendar,draft.comment);
        draft=null;
      } else throw new Error('Check the draft status before continuing.');
    }
    return snapshot(access);
  }
  return {read,write,publishedCalendar,calendarsFor};
}
