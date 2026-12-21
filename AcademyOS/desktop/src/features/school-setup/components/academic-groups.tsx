'use client';

import {useRef,useState} from 'react';
import {BookOpen,GraduationCap,History,Plus,RefreshCw,Search,Shield,UsersRound} from 'lucide-react';
import {useAcademicResource,useSampleAcademicData} from '@/shared/hooks/use-academic-resource';
import {AppLoading,AppToast} from '@/shared/ui/workspace-data';
import {Empty} from '@/shared/ui/primitives';
import {groupEndpoint,groupSubjects,type AcademicGroup,type GroupAccess,type GroupData,type GroupKind} from '../lib/academic-groups';
import {GroupEditor} from './group-editor';
import {GroupHistoryDialog} from './group-history';
import './academic-groups.css';

const sections = {
  composite:{label:'Teaching groups',icon:UsersRound,create:'New group',empty:'No teaching groups yet',
    description:'Teach students from different classes together. Their regular classes stay the same.'},
  elective:{label:'Electives',icon:BookOpen,create:'New elective',empty:'No electives yet',
    description:'Combine sections for an optional subject. Each student can take that subject once.'},
  house:{label:'Houses',icon:Shield,create:'',empty:'No houses yet',
    description:'Assign teachers and students to existing houses. Each student can join one house.'},
};
type Panel={workspaceId:string;access:GroupAccess};
type Dialog={view:'history';group:AcademicGroup}|{view:'editor';group?:AcademicGroup};

export function AcademicGroups({workspaceId,access}:Panel) {
  const sample=useSampleAcademicData();
  const trigger=useRef<HTMLButtonElement>(null);
  const [opened,setDialog]=useState<Dialog & {workspaceId:string;campusId:string}>();
  const [campus,setCampus]=useState('');
  const [kind,setKind]=useState<GroupKind>('composite');
  const [query,setQuery]=useState('');
  const [message,setMessage]=useState('');
  const params=new URLSearchParams({workspaceId,access});
  if (campus) params.set('campusId',campus);
  const {data,loading,error,reload}=useAcademicResource<GroupData>(
    groupEndpoint+'?'+params,true,
  );
  const selected=data?.campusId;
  const dialog=opened?.workspaceId===workspaceId&&opened.campusId===selected?opened:undefined;
  const campusName=data?.campuses.find(c=>c.id===selected)?.name;
  const section=sections[kind];
  const missingSubject=data&&kind!=='house'&&!groupSubjects(data,kind).length;
  const teachers=new Map(data?.teachers.map(t=>[t.id,t.name]));
  const groups=data?.groups.filter(g=>g.kind===kind)??[];
  const active=groups.filter(g=>!g.archived);
  const archived=groups.filter(g=>g.archived);
  const term=query.trim().toLowerCase();
  const teacherNames=(g:AcademicGroup)=>g.teacherIds.map(id=>teachers.get(id)).filter(Boolean);
  const visible=active.filter(g=>[g.name,g.subject,...teacherNames(g)].some(value=>value?.toLowerCase().includes(term)));
  function open(button:HTMLButtonElement,next:Dialog) {
    if (!selected) return;
    trigger.current=button;
    setMessage('');
    setDialog({...next,workspaceId,campusId:selected});
  }
  function history(group:AcademicGroup) {
    return <button type="button" className="agp-history-button" aria-label={'History for '+group.name} aria-haspopup="dialog"
      onClick={event=>open(event.currentTarget,{view:'history',group})}><History size={15} aria-hidden="true"/>History</button>;
  }
  const owner=access==='owner';
  return <section className="agp-panel" id="academic-groups" aria-label="Groups and houses" data-ph-no-capture data-ph-no-record>
    <div className="agp-top">
      {!owner&&<h2>Groups &amp; houses</h2>}
      <div className="agp-switcher" role="group" aria-label="Group type">
        {(Object.keys(sections) as GroupKind[]).map(key=>{
          const {label,icon:Icon}=sections[key];
          return <button type="button" key={key} aria-pressed={kind===key} onClick={()=>{
            setKind(key);setQuery('');setMessage('');
          }}><Icon size={16} aria-hidden="true"/>{label}</button>;
        })}
      </div>
      <div className="agp-campus">
        {data&&selected&&<label>Campus<select value={selected} onChange={e=>{
          setCampus(e.target.value);setQuery('');setMessage('');setDialog(undefined);
        }}>{data.campuses.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
        <button className="button" type="button" disabled={loading} aria-label="Refresh groups" title="Refresh groups"
          onClick={reload}><RefreshCw aria-hidden="true" size={16}/></button>
      </div>
    </div>
    {error&&<p role="alert" className="agp-error">{error} {campus&&<button type="button" className="text-button" onClick={()=>setCampus('')}>Reload campuses</button>}</p>}
    {loading&&!data&&<AppLoading label="Loading groups…"/>}
    {data&&!selected&&<Empty title="No campus available" body="A school administrator can check your campus assignment."/>}
    {data&&selected&&<>
      <div className="agp-intro">
        <p>{section.description}</p>
        {kind!=='house'&&<button className="button primary" type="button" aria-haspopup="dialog" disabled={missingSubject||loading}
          onClick={e=>open(e.currentTarget,{view:'editor'})}><Plus size={16} aria-hidden="true"/>{section.create}</button>}
        {kind==='house'&&owner&&!sample&&<a className="button" href="/workspace/academics#house-points">Manage houses</a>}
      </div>
      {missingSubject&&<p className="agp-note">{data.subjects.length?
        'In Academic year, mark a subject as elective for at least one grade before creating an elective.':
        'Add a subject in Academic year before creating a group.'}</p>}
      {!!active.length&&<div className="agp-register">
        <div className="agp-list-tools">
          <strong>{active.length} {active.length===1?'active '+(kind==='house'?'house':kind==='elective'?'elective':'group'):'active '+section.label.toLowerCase()}</strong>
          <label className="agp-search"><Search aria-hidden="true" size={15}/><input type="search" aria-label="Search groups" placeholder={kind==='house'?'Find by house or teacher':'Find by name, subject or teacher'} value={query} onChange={e=>setQuery(e.target.value)}/></label>
        </div>
        {!visible.length&&<p className="agp-note">No matches. Try a different search.</p>}
        <ul className="agp-list" aria-label={section.label+' at '+campusName}>
          {visible.map(group=>{
            const count=group.studentIds.length, seats=group.capacity;
            const names=teacherNames(group);
            return <li key={group.id}>
              <div className="agp-identity">
                <h3>{group.name}</h3>
                {group.subject&&<span>{group.subject}</span>}
              </div>
              <div className="agp-teacher">
                <span><GraduationCap size={16} aria-hidden="true"/>{names.length===1?'Teacher':'Teachers'}</span>
                <strong>{names.length?names.slice(0,2).join(', ')+(names.length>2?' +'+(names.length-2):''):'Unassigned'}</strong>
              </div>
              <div className="agp-seats" data-full={count===seats}>
                {seats===null?<span>Set a student limit</span>:<>
                  <strong>{count} of {seats} seats</strong>
                  <progress value={count} max={seats} aria-label={'Occupied seats in '+group.name}/>
                  <span>{count===seats?'Full':(seats-count)+' available'}</span>
                </>}
              </div>
              <div className="agp-actions">
                {history(group)}
                <button type="button" className="button" aria-haspopup="dialog" aria-label={'Manage '+group.name}
                  onClick={e=>open(e.currentTarget,{view:'editor',group})}>Manage</button>
              </div>
            </li>;
          })}
        </ul>
      </div>}
      {!active.length&&<div className="agp-blank"><strong>{section.empty}</strong>
        {!missingSubject&&<p>{kind==='house'?'School Admins can add houses in Academic year.':'Create one to choose a subject, set a student limit and assign teachers.'}</p>}
      </div>}
      {archived.length>0&&<details key={kind+selected} className="agp-archive">
        <summary>Archived ({archived.length})</summary>
        {archived.map(g=><div key={g.id}><strong>{g.name}</strong>{history(g)}</div>)}
      </details>}
      {dialog?.view==='editor'&&<GroupEditor workspaceId={workspaceId} access={access} kind={kind} data={data}
        group={dialog.group} returnFocus={trigger} onClose={()=>setDialog(undefined)}
        onSaved={text=>{setDialog(undefined);setQuery('');setMessage(text);reload();}}/>}
      {dialog?.view==='history'&&<GroupHistoryDialog workspaceId={workspaceId} access={access} campusId={selected}
        group={dialog.group} timezone={data.timezone} returnFocus={trigger} onClose={()=>setDialog(undefined)}/>}
    </>}
    <AppToast message={message||undefined}/>
  </section>;
}
