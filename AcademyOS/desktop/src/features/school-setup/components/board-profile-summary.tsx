import {BookOpen,CheckCircle2,Clock3,FilePenLine,History,Send,Undo2} from 'lucide-react';
import {RecordTime} from '@/shared/ui/record-facts';
import type {BoardEvent,BoardProfile,BoardTemplate} from '../lib/board-profiles';

export function boardName(profile:BoardProfile) {
  return profile.board==='State'?profile.stateBoard:profile.board==='CISCE'?'CISCE (ICSE / ISC)':'CBSE';
}

const components=['theory','practical','internal'] as const;
const labels={theory:'Theory',practical:'Practical',internal:'Internal'};
const languageCount=(n:number)=>n===0?'No minimum':String(n);

function Template({item}:{item:BoardTemplate}) {
  return <li>
    <div className="bp-row"><h4>{item.name}</h4><span>{item.maxMarks} {item.maxMarks===1?'mark':'marks'}</span></div>
    <div className="bp-bar" aria-hidden="true">{components.filter(key=>item[key]>0).map(key=>
      <span key={key} className={'bp-'+key} style={{width:item[key]+'%'}}/>)}</div>
    <ul className="bp-legend">
      {components.map(key=><li key={key}>
        <i aria-hidden="true" className={'bp-'+key}/>{labels[key]} <strong>{item[key]}%</strong>
      </li>)}
    </ul>
  </li>;
}

export function BoardSummary({profile}:{profile:BoardProfile}) {
  return <div className="bp-summary">
    <h3>Academic rules</h3>
    <dl className="bp-rules">
      <div><dt>Pass mark</dt><dd>{profile.passPercent}%</dd></div>
      <div><dt>Minimum attendance</dt><dd>{profile.attendancePercent}%</dd></div>
      <div><dt>Required languages</dt><dd>{languageCount(profile.languages)}</dd></div>
    </dl>
    {profile.notes&&<div className="bp-notes"><strong>Additional rules</strong><p>{profile.notes}</p></div>}
    <h3>Assessment templates</h3>
    <ul className="bp-templates">{profile.templates.map(item=><Template item={item} key={item.name}/>)}</ul>
  </div>;
}

function differences(old:BoardProfile,next:BoardProfile) {
  const lines:string[]=[];
  function changed(label:string,a:string|number,b:string|number,unit='') {
    if(a!==b) lines.push(label+' changes from '+a+unit+' to '+b+unit+'.');
  }
  changed('Board',boardName(old),boardName(next));
  changed('Pass mark',old.passPercent,next.passPercent,'%');
  changed('Minimum attendance',old.attendancePercent,next.attendancePercent,'%');
  changed('Language requirement',languageCount(old.languages),languageCount(next.languages));
  if(old.notes!==next.notes) lines.push(next.notes?'Additional rules updated.':'Additional rules removed.');
  for(const before of old.templates) {
    const after=next.templates.find(t=>t.name===before.name);
    if (!after) {lines.push('Removes '+before.name+'.');continue;}
    changed(before.name+' total',before.maxMarks,after.maxMarks,' marks');
    for (const key of components) changed(before.name+' · '+labels[key],before[key],after[key],'%');
  }
  for(const t of next.templates) if(!old.templates.some(item=>item.name===t.name)) lines.push('Adds '+t.name+'.');
  if(!lines.length && old.templates.some((t,index)=>next.templates[index]?.name!==t.name)) lines.push('Changes the order of the assessment templates.');
  return lines;
}

export function BoardChanges({current,proposed}:{current:BoardProfile;proposed:BoardProfile}) {
  const changes=differences(current,proposed);
  return <section className="bp-card bp-diff">
    <h3>What would change</h3>
    {changes.length?<ul>{changes.map((line,i)=><li key={i}>{line}</li>)}</ul>:<p>These settings match the current profile.</p>}
    {current.notes&&current.notes!==proposed.notes&&<details>
      <summary>Current additional rules</summary><p>{current.notes}</p>
    </details>}
  </section>;
}

const verbs={
  save:['Saved a draft',FilePenLine],
  submit:['Sent for review',Send],
  approve:['Approved version',CheckCircle2],
  return:['Requested changes',Undo2],
  restore:['Started a draft from version',History],
  discard:['Discarded a draft',BookOpen],
} as const;

export function BoardActivity({events,zone}:{events:BoardEvent[];zone:string}) {
  return <section className="bp-card bp-activity">
    <h3><Clock3 size={17} aria-hidden="true"/>Recent activity</h3>
    <ol>{events.map(({actor,at,action,version,reason},index)=>{
      const [title,Symbol]=verbs[action as keyof typeof verbs]??['Updated the profile',FilePenLine];
      return <li key={at+'-'+index}>
        <Symbol size={16} aria-hidden="true"/>
        <div>
          <strong>{title}{(action==='approve'||action==='restore')&&version?' '+version:''}</strong>
          <span>{actor}</span>
          <RecordTime at={at} timezone={zone}/>
          {reason&&<p>{reason}</p>}
        </div>
      </li>;
    })}</ol>
  </section>;
}
