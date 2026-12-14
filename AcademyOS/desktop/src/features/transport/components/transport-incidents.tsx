'use client';

import {BusFront,Check,CircleCheck,Clock3,Flag,MapPin,RefreshCw,Route,School,Send,TriangleAlert,Wrench} from 'lucide-react';
import {RecordTime} from '@/shared/ui/record-facts';
import {IncidentFact,IncidentHeading} from '@/shared/ui/incident-report';
import {timeZoneName} from '@/shared/lib/time-zone-name';
import Link from 'next/link';
import {useEffect,useId,useRef,useState,type FormEvent} from 'react';
import {
  incidentKinds,incidentSeverities,transportIncidentsChanged,type IncidentAudience,type IncidentBanner,
  type IncidentPage,type TransportIncident,
} from '@/features/transport/lib/transport-incidents';
import {browserSupabase} from '@/shared/lib/supabase/browser';
import {tripDirections,type TransportTripDetail} from '@/features/transport/lib/transport';
import {Pagination} from '@/shared/ui/pagination';
import {Badge,Field} from '@/shared/ui/primitives';
import {useAcademicRequest,useAcademicResource} from '@/shared/hooks/use-academic-resource';
import '@/shared/styles/department-surface.css';
import './transport-incidents.css';
import {dateLabel,dateFormat} from '@/shared/lib/dates';

const endpoint='/api/staff/transport/incidents';
const fallbackRefresh=10_000;

function incidentUrl(workspaceId:string,params:Record<string,string>) {
  return endpoint+'?'+new URLSearchParams({workspaceId,...params});
}
function useWriteIncident() {
  const request=useAcademicRequest();
  return (values:Record<string,unknown>)=>request(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(values)});
}
function refreshInbox(workspaceId:string,audience:IncidentAudience) {
  window.dispatchEvent(new CustomEvent(transportIncidentsChanged,{detail:{workspaceId,audience}}));
}

export function TransportIncidentAlerts({workspaceId,audience,hideBanner}:{workspaceId:string;audience:IncidentAudience;hideBanner?:boolean}) {
  const resource=useAcademicResource<IncidentBanner>(incidentUrl(workspaceId,{view:'banner',audience}),true);
  const {data,reload}=resource;
  const topicKey=JSON.stringify(data?.topics??[]);

  useEffect(()=>{
    function refresh() {
      refreshInbox(workspaceId,audience);
    }
    function localRefresh(event:Event) {
      if(event instanceof CustomEvent&&event.detail?.workspaceId===workspaceId&&event.detail?.audience===audience)reload();
    }
    function visibleRefresh() {
      if(document.visibilityState==='visible')refresh();
    }
    const timer=window.setInterval(visibleRefresh,fallbackRefresh);
    document.addEventListener('visibilitychange',visibleRefresh);
    window.addEventListener(transportIncidentsChanged,localRefresh);
    return ()=>{
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange',visibleRefresh);
      window.removeEventListener(transportIncidentsChanged,localRefresh);
    };
  },[workspaceId,audience,reload]);

  useEffect(()=>{
    const topics=JSON.parse(topicKey) as string[];
    if(!topics.length)return;
    let closed=false;
    let release=()=>{};
    function changed() {
      if(closed)return;
      refreshInbox(workspaceId,audience);
    }
    async function subscribe() {
      try {
        const client=browserSupabase();
        await client.realtime.setAuth();
        if(closed)return;
        const channels=topics.map(topic=>client.channel(topic,{config:{private:true}})
          .on('broadcast',{event:'changed'},changed)
          .subscribe(status=>{if(status==='SUBSCRIBED')changed()}));
        release=()=>{for(const channel of channels)void client.removeChannel(channel)};
      } catch { /* The periodic refresh continues when Realtime is unavailable. */ }
    }
    void subscribe();
    return ()=>{closed=true;release()};
  },[topicKey,workspaceId,audience,reload]);

  if(hideBanner)return null;
  return <div aria-live="polite" aria-atomic="true">
    {!!data?.outstanding&&data.latest&&<aside className="transport-alert-banner" data-urgent={data.urgent>0}>
      <div><strong>{data.outstanding} unacknowledged transport {data.outstanding===1?'incident':'incidents'}{data.urgent>0?' · '+data.urgent+' urgent':''}</strong>
        <p>{data.latest.title} on {data.latest.routeName}{data.latest.location&&' near '+data.latest.location}</p>
        {data.latest.reportedAt&&<p>Reported <RecordTime at={data.latest.reportedAt} timezone={data.timezone}/></p>}</div>
      <Link className="button" href={audience==='director'?'/director/transport-incidents':'#transport-incident-inbox'}>Review incidents</Link>
    </aside>}
  </div>;
}

export function TransportIncidentInbox({workspaceId,audience}:{workspaceId:string;audience:IncidentAudience}) {
  const [page,setPage]=useState(0);
  const writeIncident=useWriteIncident();
  const [filter,setFilter]=useState<'outstanding'|'all'>('outstanding');
  const [pending,setPending]=useState('');
  const [saveError,setSaveError]=useState('');
  const [message,setMessage]=useState('');
  const resource=useAcademicResource<IncidentPage>(incidentUrl(workspaceId,{view:'inbox',audience,filter,page:String(page)}),true);
  const {data,reload}=resource;

  useEffect(()=>{
    function onRefresh(event:Event) {
      if(event instanceof CustomEvent&&event.detail?.workspaceId===workspaceId&&event.detail?.audience===audience)reload();
    }
    window.addEventListener(transportIncidentsChanged,onRefresh);
    return ()=>window.removeEventListener(transportIncidentsChanged,onRefresh);
  },[workspaceId,audience,reload]);

  async function acknowledge(id:string) {
    if(pending)return;
    setPending(id);
    setSaveError('');
    setMessage('');
    try {
      await writeIncident({workspaceId,audience,action:'acknowledge',id});
      setMessage('Report acknowledged. You can find it in All reports.');
      if(filter==='outstanding'&&page>0&&data?.records.length===1)setPage(page-1);
      refreshInbox(workspaceId,audience);
    } catch(caught) {
      setSaveError(caught instanceof Error?caught.message:'Could not acknowledge this incident.');
    } finally {setPending('')}
  }

  return <section id="transport-incident-inbox" className="arts-assets" aria-labelledby="transport-incident-title">
    <header className="arts-assets-heading"><div><h2 id="transport-incident-title">{audience==='director'?'Incident reports':'Transport incidents'}</h2>
      <p>Acknowledge a report to let transport staff know you’ve reviewed it.</p></div>
      <button type="button" className="button" disabled={resource.loading} onClick={reload}><RefreshCw size={15} aria-hidden="true"/>Refresh</button>
    </header>
    <nav className="arts-assets-tabs" aria-label="Incident views">
      <button type="button" className="button" aria-pressed={filter==='outstanding'}
        onClick={()=>{setFilter('outstanding');setPage(0);setMessage('')}}>Needs review</button>
      <button type="button" className="button" aria-pressed={filter==='all'}
        onClick={()=>{setFilter('all');setPage(0);setMessage('')}}>All reports</button>
    </nav>
    {message&&<p className="arts-assets-message" role="status">{message}</p>}
    {saveError&&<p className="error" role="alert">{saveError}</p>}
    <IncidentList resource={resource} empty={filter==='all'?'No incidents reported.':'No incidents awaiting acknowledgement.'}
      onAcknowledge={acknowledge} pending={pending}/>
    <Pagination page={page} hasMore={data?.hasMore} loading={resource.loading||!!pending} onChange={setPage}/>
  </section>;
}

export function TripIncidents({workspaceId,trip,disabled,onSaving}:{
  workspaceId:string;trip:TransportTripDetail;disabled:boolean;onSaving:(busy:boolean)=>void;
}) {
  const [page,setPage]=useState(0);
  const writeIncident=useWriteIncident();
  const tripId=trip.id;
  const [formId,setFormId]=useState<string>();
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const titleRef=useRef<HTMLInputElement>(null);
  const formLabel=useId();
  const resource=useAcademicResource<IncidentPage>(incidentUrl(workspaceId,{view:'trip',tripId,page:String(page)}),true);

  const maxTime=trip.completedAt&&dateFormat('sv-SE',{year:'numeric',month:'2-digit',day:'2-digit',
    hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZone:trip.timezone}).format(new Date(trip.completedAt)).replace(' ','T');
  useEffect(()=>{if(formId)titleRef.current?.focus()},[formId]);
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(!formId||busy||disabled)return;
    const values=Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    onSaving(true);
    setError('');
    try {
      await writeIncident({...values,workspaceId,tripId,id:formId,action:'report'});
      setMessage('Incident logged and added to leadership’s inbox.');
      setFormId(undefined);setPage(0);resource.reload();
    } catch(caught) {
      setError(caught instanceof Error?caught.message:'Could not save the incident.');
    } finally {
      setBusy(false);
      onSaving(false);
    }
  }

  return <section className="trip-incidents" aria-label="Trip incidents">
    <header className="arts-assets-heading">
      <h3 className="transport-trip-heading">Incidents</h3>
      {!formId&&<button type="button" className="button" disabled={disabled}
        onClick={()=>{setFormId(crypto.randomUUID());setMessage('');setError('')}}>Report incident</button>}
    </header>
    {message&&<p className="arts-assets-message" role="status">{message}</p>}
    {formId?<form className="trip-incident-form" aria-labelledby={formLabel} onSubmit={submit}>
      <h4 id={formLabel}>Report incident</h4>
      <fieldset disabled={busy}>
        <div className="arts-asset-fields">
          <Field label="Type"><select name="kind" required defaultValue="">
            <option value="">Choose a type</option>{Object.entries(incidentKinds).map(([key,label])=><option key={key} value={key}>{label}</option>)}
          </select></Field>
          <Field label="Urgency"><select name="severity" defaultValue="standard">
            {Object.entries(incidentSeverities).map(([key,label])=><option key={key} value={key}>{label}</option>)}
          </select></Field>
        </div>
        <Field label="Title"><input ref={titleRef} name="title" required maxLength={100} placeholder="e.g. Morning pickup delayed"/></Field>
        {resource.data?.supportsIncidentTime&&<Field label="When it happened (optional)"
          hint={timeZoneName(trip.timezone)+'. Leave blank if unknown. The report time is saved automatically.'}>
          <input type="datetime-local" name="occurredAt" min={trip.date+'T00:00'} max={maxTime??undefined}/>
        </Field>}
        <Field label="Location (optional)"><input name="location" maxLength={160} placeholder="Stop, street or landmark"/></Field>
        <Field label="What happened?"><textarea name="details" placeholder="Describe what happened, the impact on the trip and any action taken." rows={4} required maxLength={1200}/></Field>
      </fieldset>
      {error&&<p className="error" role="alert">{error}</p>}
      <div className="arts-asset-form-actions">
        <button type="button" className="button" disabled={busy} onClick={()=>setFormId(undefined)}>Cancel</button>
        <button type="submit" className="button primary" disabled={busy||disabled}>{busy?'Reporting…':'Report and alert leadership'}</button>
      </div>
    </form>:<>
      <IncidentList resource={resource} empty="No incidents reported for this trip."/>
      <Pagination page={page} hasMore={resource.data?.hasMore} loading={resource.loading} onChange={setPage}/>
    </>}
  </section>;
}

function IncidentList({resource,empty,onAcknowledge,pending}:{
  resource:ReturnType<typeof useAcademicResource<IncidentPage>>;empty:string;onAcknowledge?:(id:string)=>void;pending?:string;
}) {
  const {data,loading,error,reload}=resource;
  return <>
    {loading&&!data&&<p className="arts-assets-message" role="status">Loading incidents…</p>}
    {error&&<p role="alert" className="error">{error}{' '}<button type="button" className="text-button" onClick={reload}>Retry</button></p>}
    {data&&!data.records.length&&<p className="arts-assets-message">{empty}</p>}
    {!!data?.records.length&&<ul className="incident-list transport-reports" aria-label="Incident reports">
      {data.records.map(incident=><li key={incident.id}>
        <IncidentReport incident={incident} timezone={data.timezone} pending={pending} onAcknowledge={onAcknowledge}/>
      </li>)}
    </ul>}
  </>;
}

const kindIcons={delay:Clock3,breakdown:Wrench,safety:TriangleAlert,other:BusFront};

function IncidentReport({incident,timezone,pending,onAcknowledge}:{
  incident:TransportIncident;timezone:string;pending?:string;onAcknowledge?:(id:string)=>void;
}) {
  const {kind,acknowledgedAt,occurredAt,reportedAt,tripStartedAt,tripCompletedAt}=incident;
  const urgent=incident.severity==='urgent';
  const events=[
    {label:'Trip started',at:tripStartedAt,icon:BusFront},
    {label:'Incident occurred',at:occurredAt,icon:kindIcons[kind]},
    {label:'Reported',at:reportedAt,by:incident.reportedBy,icon:Send},
    {label:'Trip ended',at:tripCompletedAt,icon:Flag},
    {label:'Acknowledged',at:acknowledgedAt,by:incident.acknowledgedBy,icon:Check},
  ].flatMap(event=>event.at?[{...event,at:event.at}]:[])
    .sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));

  return <article className="transport-report" aria-label={incident.title}>
    <div className="incident-summary">
      <IncidentHeading title={incident.title} icon={kindIcons[kind]} urgent={urgent}>
        <div className="incident-type"><span>{incidentKinds[kind]}</span>
          <Badge tone={urgent?'rose':'neutral'}>{incidentSeverities[incident.severity]} priority</Badge>
        </div>
      </IncidentHeading>
      <p className="incident-description">{incident.details}</p>
      <dl className="incident-facts">
        <IncidentFact label="Incident time" icon={Clock3}>
          {occurredAt?<RecordTime at={occurredAt} timezone={timezone}/>:<span className="incident-unknown">Exact time not recorded</span>}
        </IncidentFact>
        <IncidentFact label="Location" icon={MapPin}>
          {incident.location||<span className="incident-unknown">Not specified</span>}
        </IncidentFact>
        <IncidentFact label="Route" icon={Route}>
          {incident.routeName} ({incident.routeCode})
          <small>{tripDirections[incident.direction]} on <time dateTime={incident.serviceOn}>{dateLabel(incident.serviceOn,{day:'numeric',month:'short',year:'numeric'})}</time></small>
        </IncidentFact>
        <IncidentFact label="Campus" icon={School}>{incident.campusName}</IncidentFact>
      </dl>
    </div>
    <div className="incident-history">
      <div className="incident-history-label"><h4>Timeline</h4><span>{timeZoneName(timezone)}</span></div>
      <ol aria-label="Incident timeline">
        {events.map(({label,at,by,icon:Icon})=><li key={label}>
          <span className="incident-marker"><Icon size={14} aria-hidden="true"/></span>
          <div><strong>{label}</strong>{by&&<> by {by}</>}
            <RecordTime at={at} timezone={timezone}/>
          </div>
        </li>)}
      </ol>
      <div className="incident-decision" data-reviewed={!!acknowledgedAt}>
        {acknowledgedAt?<><CircleCheck size={17} aria-hidden="true"/>Reviewed by leadership</>
          :onAcknowledge?<button type="button" className="button primary" disabled={!!pending}
              onClick={()=>onAcknowledge(incident.id)}>
              <Check size={16} aria-hidden="true"/>{pending===incident.id?'Acknowledging…':'Acknowledge report'}
            </button>
          :<><Clock3 size={16} aria-hidden="true"/>Awaiting leadership review</>}
      </div>
    </div>
  </article>;
}
