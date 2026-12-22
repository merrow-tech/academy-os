import {performingArtsRole} from '@/features/arts/lib/performing-arts';
import {sportsRole} from '@/features/sports/lib/sports-pe';
import {facilitiesRole} from '@/features/facilities/lib/facilities';
import {transportRole} from '@/features/transport/lib/transport';
import {hrRole} from '@/features/hr/lib/hr';
import {feeAmount,type FeeOverview} from '@/features/finance/lib/fees';
import {dateFormat} from '@/shared/lib/dates';
import type {MetricTone} from '@/shared/ui/workspace-data';

// Each department opens on its own name and purpose rather than a generic "Staff overview".
export const departmentHeadings:Record<string,{title:string;description:string}>={
 Academics:{title:'Academic overview',description:'Review proposed calendars and school closures, check staffing gaps and follow the published schedule.'},
 'Front office':{title:'Front office',description:'Visitors on site, authorised pickup, substitutions and the mail register.'},
 Admissions:{title:'Admissions',description:'Move enquiries through the pipeline and keep the student register complete.'},
 Finance:{title:'Finance',description:'The fee ledger, collections and store purchase approvals.'},
 Library:{title:'Library',description:'The circulation desk, catalogue and library clearance.'},
 'Science Labs':{title:'Science labs',description:'Lab bookings, practical sessions and stock across your campuses.'},
 [performingArtsRole]:{title:'Performing arts',description:'Rehearsals, performances, ensembles and the instrument and costume store.'},
 [sportsRole]:{title:'Sports & PE',description:'Teams and fixtures, venue bookings, fitness tests, awards and house points.'},
 [facilitiesRole]:{title:'Facilities & stores',description:'Work orders, safety audits, room bookings, stores and assets.'},
 [transportRole]:{title:'Transport',description:'Vehicles, drivers, routes and trips across your campuses.'},
 [hrRole]:{title:'People & HR',description:'The staff register, recruitment, leave, attendance and payroll.'},
 Examinations:{title:'Examinations',description:'Datesheets and report cards for this session.'},
 Principal:{title:'Principal',description:'Approvals, campus activity and staff across your school.'},
 Communications:{title:'Communications',description:'Department notices and the school calendar.'},
};

/** One cell of the department summary strip (the `Metric` shape rendered by `SummaryStrip`). */
export type DepartmentMetric = {label:string;value:string|number;note:string;href:string;tone?:MetricTone};

const warn = (count:number,tone:MetricTone='warning'):MetricTone => count>0 ? tone : 'neutral';
const plural = (count:number,one:string,many=one+'s') => count+' '+(count===1?one:many);

// Summary notes arrive with ISO dates ("Due back 2026-12-05"); show them the way people read dates.
const isoDate=/\b(\d{4})-(\d{2})-(\d{2})\b/g;
export const readableNote=(note:string)=>note.replace(isoDate,(_,y,m,d)=>dateFormat('en-IN',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'})
 .format(new Date(Date.UTC(+y,+m-1,+d))));

/** One presentation for live counts and in-memory preview counts. No data access here. */
export const departmentMetrics = {
  library({titles,onLoan,overdue,dueToday,today}:{titles:number;onLoan:number;overdue:number;dueToday:number;today:string}):DepartmentMetric[] {
    const href = '#library-circulation';
    return [
      {label:'Titles in catalogue',value:titles,note:'Books in the school library',href},
      {label:'Copies on loan',value:onLoan,note:'Still with borrowers',href},
      {label:'Overdue loans',value:overdue,note:overdue?'Past their due date':'Nothing overdue',href,tone:warn(overdue,'critical')},
      {label:'Returns due today',value:dueToday,note:'Due back '+today,href},
    ];
  },
  finance(totals:FeeOverview,today:string):DepartmentMetric[] {
    const href = '#staff-fees', amount = (paise:number) => feeAmount(Number(paise) || 0);
    const overdue = Number(totals.overdue) || 0;
    return [
      {label:'Collected this month',value:amount(totals.collected_month),note:'Since the 1st, after cancelled receipts',href},
      {label:'Unpaid fees',value:amount(totals.outstanding),note:'Includes overdue fees',href},
      {label:'Overdue fees',value:amount(overdue),note:overdue?'Unpaid after the due date':'Nothing overdue',href,tone:warn(overdue,'critical')},
      {label:'Collected today',value:amount(totals.collected_today),note:'Receipts recorded '+today,href},
    ];
  },
  admissions({stage,due}:{stage:(name:string)=>number;due:number}):DepartmentMetric[] {
    const href = '#staff-admissions';
    return [
      {label:'Open enquiries',value:stage('enquiry'),note:'Families yet to apply',href},
      {label:'Applications in progress',value:stage('applied')+stage('interaction'),note:'Applications, interviews and tests',href},
      {label:'Offers awaiting acceptance',value:stage('offered'),note:stage('fee_verified')?plural(stage('fee_verified'),'other applicant')+' awaiting enrolment after fee verification':stage('offered')?'Waiting for families to respond':'No offers awaiting a reply',href},
      {label:'Follow-ups due',value:due,note:due?'Due today or earlier':'No follow-ups due',href,tone:warn(due)},
    ];
  },
  transport({routes,vehicles,trips,incidents,urgent,campuses,today}:{
    routes:number;vehicles:number;trips:number;incidents:number;urgent:number;campuses:number;today:string;
  }):DepartmentMetric[] {
    const href = '#transport-register';
    return [
      {label:'Active routes',value:routes,note:plural(campuses,'campus','campuses'),href},
      {label:'Active vehicles',value:vehicles,note:'Listed as in service',href},
      {label:'Trips today',value:trips,note:'Pickup and drop-off runs started '+today,href},
      {label:'Open incidents',value:incidents,note:incidents?urgent?urgent+' urgent, awaiting leadership review':'Waiting for leadership review':'No open incidents',
        href,tone:urgent?'critical':warn(incidents)},
    ];
  },
  hr({staff,pending,vacancies,onboarding}:{staff:number;pending:number;vacancies:number;onboarding:number}):DepartmentMetric[] {
    return [
      {label:'Active staff',value:staff,note:'On your campus staff register',href:'#hr-register'},
      {label:'Pending leave requests',value:pending,note:pending?'Awaiting a decision':'No leave requests waiting',href:'#hr-leave',tone:warn(pending)},
      {label:'Open vacancies',value:vacancies,note:'Accepting candidates',href:'#hr-recruitment'},
      {label:'Onboarding in progress',value:onboarding,note:'New staff with setup tasks left',href:'#hr-onboarding'},
    ];
  },
  examinations(exams:{upcoming:number;drafts:number;capped:boolean},through:string,pending:number,published:number):DepartmentMetric[] {
    const shown = (count:number) => exams.capped ? count+'+' : count;
    return [
      {label:'Upcoming exams',value:shown(exams.upcoming),note:'Next 14 days, to '+through,href:'#exam-datesheets'},
      {label:'Exams still in draft',value:shown(exams.drafts),note:exams.drafts?'Not yet published to families':'All upcoming exams published',
        href:'#exam-datesheets',tone:warn(exams.drafts)},
      {label:'Report cards awaiting approval',value:pending,note:'Sent for leadership review',href:'#staff-report-cards'},
      {label:'Report cards published',value:published,note:'Visible to families',href:'#staff-report-cards'},
    ];
  },
  frontOffice({onSite,pending,overdue,open,due}:{onSite:number;pending:number;overdue:number;open:number;due:number}):DepartmentMetric[] {
    return [
      {label:'Visitors on site',value:onSite,note:onSite?'Checked in, not yet checked out':'No visitors on site',href:'#staff-visitors'},
      {label:'Mail follow-ups open',value:pending,note:'Incoming and outgoing mail needing a reply or action',href:'#staff-mail-register'},
      {label:'Mail follow-ups overdue',value:overdue,note:overdue?'Past their follow-up date':'Nothing overdue',href:'#staff-mail-register',tone:warn(overdue,'critical')},
      {label:'Open enquiries',value:open,note:plural(due,'follow-up')+' due',href:'#staff-admissions',tone:warn(due)},
    ];
  },
};
