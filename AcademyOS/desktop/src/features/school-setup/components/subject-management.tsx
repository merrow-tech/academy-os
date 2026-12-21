'use client';

import {useState,type FormEvent,type RefObject} from 'react';
import {Check,Copy,X} from 'lucide-react';
import {Modal} from '@/shared/ui/primitives';
import type {Academic} from '../lib/model';
import {languageOptions,subjectProfileError,type SubjectOffering,type SubjectProfile} from '../lib/subject-profiles';
import './subject-management.css';

function WeightSplit({theory,practical}:Pick<SubjectOffering,'theory'|'practical'>) {
  return <div className="subject-split">
    <div aria-hidden="true"><i style={{width:theory+'%'}}/></div>
    <span>{theory}% theory</span><span>{practical}% practical</span>
  </div>;
}

function ProfileSummary({profile,grade,grades}:{profile:SubjectProfile;grade:string;grades:string[]}) {
  const rows=profile.offerings.filter(row=>!grade||row.grade===grade);
  const first=rows[0];
  const removed=profile.offerings.filter(row=>!grades.includes(row.grade));
  const sameRule=rows.every(row=>row.rule===first.rule);
  const sameLanguage=rows.every(row=>row.language===first.language);
  const sameWeight=rows.every(row=>row.theory===first.theory);
  return <>
    <div className="subject-rules">
      <strong>{sameRule?(first.rule==='compulsory'?'Compulsory':'Elective'):'Compulsory in some grades, elective in others'}</strong>
      {!grade&&<span>{rows.length===grades.length&&!removed.length?'All grades':rows.map(row=>row.grade).join(', ')}</span>}
      {!sameLanguage?<span>Language varies by grade</span>:first.language!=='none'&&<span>{languageOptions[first.language]}</span>}
      {!!removed.length&&<span className="academic-error">Review removed grades</span>}
    </div>
    {sameWeight?<WeightSplit {...first}/>:<span className="subject-varying">Weights vary by grade</span>}
  </>;
}

type RegisterProps={
  year:Academic;
  disabled:boolean;
  onEdit:(button:HTMLButtonElement,name:string)=>void;
  onRemove:(name:string)=>void;
};

export function SubjectRegister({year,disabled,onEdit,onRemove}:RegisterProps) {
  const [filter,setFilter]=useState('');
  const grade=year.grades.includes(filter)?filter:'';
  const profiles=new Map(year.subjectProfiles?.map(item=>[item.name,item]));
  const visible=year.subjects.filter(name=>!grade||!profiles.has(name)||profiles.get(name)?.offerings.some(row=>row.grade===grade));
  if (!year.subjects.length) return <p className="academic-date-help">Add a subject below to set its code, grades and assessment weights.</p>;
  return <div className="subject-register">
    <div className="subject-toolbar">
      <span>{grade?visible.length+' of '+year.subjects.length+' subjects available':profiles.size+' of '+year.subjects.length+' configured'}</span>
      <label>Show<select aria-label="Filter subjects by grade" value={grade} onChange={e=>setFilter(e.target.value)}>
        <option value="">All grades</option>
        {year.grades.map(item=><option key={item}>{item}</option>)}
      </select></label>
    </div>
    {!visible.length&&<p className="academic-date-help">No subjects offered in {grade}. Show all grades to change an offering.</p>}
    <ul aria-label="Selected subjects">
      {visible.map(name=>{
        const profile=profiles.get(name);
        return <li key={name}>
          <div className="subject-name"><strong>{name}</strong>{profile&&<span>{profile.code}</span>}</div>
          {profile?<ProfileSummary profile={profile} grade={grade} grades={year.grades}/>:
            <span className="subject-unset">Available to all grades until configured</span>}
          <div className="subject-actions">
            <button type="button" className="academic-quiet" disabled={disabled||!year.grades.length} aria-haspopup="dialog"
              aria-label={(profile?'Edit ':'Configure ')+name} onClick={event=>onEdit(event.currentTarget,name)}>{profile?'Edit':'Configure'}</button>
            <button type="button" className="app-icon-button" disabled={disabled} aria-label={'Remove '+name} onClick={()=>onRemove(name)}>
              <X size={15} aria-hidden="true"/>
            </button>
          </div>
        </li>;
      })}
    </ul>
    {!year.grades.length&&<p className="academic-date-help">Select a grade above to configure subjects.</p>}
  </div>;
}

type EditProps={
  year:Academic; name:string; stale:boolean;
  returnFocus:RefObject<HTMLButtonElement|null>;
  onClose:()=>void;
  onApply:(next:Academic)=>void;
};
type DraftRow=Omit<SubjectOffering,'theory'|'practical'> & {theory:string;practical:string};
const defaults={rule:'compulsory',language:'none',theory:'100',practical:'0'} as const;

export function SubjectEditor({year,name,stale,returnFocus,onClose,onApply}:EditProps) {
  const initial=year.subjectProfiles?.find(row=>row.name===name);
  const [code,setCode]=useState(initial?.code??'');
  const [selected,setSelected]=useState(()=>new Set(initial?.offerings.map(row=>row.grade)??year.grades));
  const [rows,setRows]=useState<DraftRow[]>(()=>year.grades.map(grade=>{
    const saved=initial?.offerings.find(item=>item.grade===grade);
    return saved?{...saved,theory:String(saved.theory),practical:String(saved.practical)}:{grade,...defaults};
  }));
  const active=rows.filter(row=>selected.has(row.grade));
  const all=active.length===rows.length;
  const removed=initial?.offerings.filter(row=>!year.grades.includes(row.grade))??[];
  const others=(year.subjectProfiles??[]).filter(row=>row.name!==name);
  const [reset,setReset]=useState(false);
  const cleanCode=code.trim().toUpperCase();
  const offerings=active.map(row=>({...row,theory:row.theory===''?NaN:Number(row.theory),practical:row.practical===''?NaN:Number(row.practical)}));
  const next={...year,subjectProfiles:reset?others:[...others,{name,code:cleanCode,offerings}]};
  const error=stale?'This school year has changed. Close this editor and discard the old draft.':
    reset?null:!active.length?'Choose at least one grade.':!cleanCode?'Enter a subject code.':subjectProfileError(next,name);
  function change(grade:string,patch:Partial<DraftRow>) {
    setRows(current=>current.map(row=>row.grade===grade?{...row,...patch}:row));
  }
  function changeWeight(grade:string,key:'theory'|'practical',value:string) {
    const n=Number(value);
    const rest=value!==''&&Number.isInteger(n)&&n>=0&&n<=100?String(100-n):'';
    change(grade,key==='theory'?{theory:value,practical:rest}:{theory:rest,practical:value});
  }
  function apply(event:FormEvent) {
    event.preventDefault();
    if (!error) onApply(next);
  }
  return <Modal title={name} className="subject-dialog" wide returnFocus={returnFocus}
    closeOnBackdrop={false} onClose={onClose} eyebrow="Subject settings">
    <form className="modal-body subject-form" onSubmit={apply}>
      {reset?<p>Remove the code, grade rules and assessment weights for {name}? The subject will be available to all grades again.</p>:<>
        <div className="subject-code">
          <label>Subject code<input autoFocus required maxLength={20} placeholder="e.g. SCI" value={code}
            autoComplete="off" spellCheck={false} onChange={e=>setCode(e.target.value.toUpperCase())}/></label>
          <p>Use a unique code for this school. It stays the same across grades.</p>
        </div>
        <fieldset>
          <legend>Offered in</legend>
          <button type="button" className="academic-quiet subject-select-all"
            onClick={()=>setSelected(new Set(all?[]:year.grades))}>{all?'Clear grades':'Select all grades'}</button>
          <div className="subject-grade-list">{year.grades.map(grade=>
            <button type="button" key={grade} aria-pressed={selected.has(grade)} onClick={()=>{
              const updated=new Set(selected);
              if (!updated.delete(grade)) updated.add(grade);
              setSelected(updated);
            }}>{selected.has(grade)&&<Check size={13} aria-hidden="true"/>}{grade}</button>
          )}</div>
          {!!removed.length&&<p role="status">Applying changes will remove settings for {removed.map(item=>item.grade).join(', ')}. These grades are no longer selected for the year.</p>}
        </fieldset>
        {!!active.length&&<div className="subject-grade-rules">
          <div className="subject-rule-heading">
            <h3>Rules by grade</h3>
            {active.length>1&&<button className="academic-quiet" type="button" onClick={()=>{
              setRows(current=>current.map(row=>selected.has(row.grade)?{...active[0],grade:row.grade}:row));
            }}><Copy size={14} aria-hidden="true"/>Use {active[0].grade} settings for all</button>}
          </div>
          <p>Change either percentage and the other adjusts to total 100%.</p>
          <div className="subject-rule-columns" aria-hidden="true">
            <span>Grade</span><span>Requirement</span><span>Language</span><span>Theory %</span><span>Practical %</span>
          </div>
          {active.map(row=><div className="subject-rule-row" key={row.grade} role="group" aria-label={row.grade}>
            <strong>{row.grade}</strong>
            <label><span>Requirement</span><select aria-label={row.grade+' requirement'} value={row.rule}
              onChange={e=>change(row.grade,{rule:e.target.value as SubjectOffering['rule']})}>
              <option value="compulsory">Compulsory</option><option value="elective">Elective</option>
            </select></label>
            <label><span>Language</span><select aria-label={row.grade+' language'} value={row.language}
              onChange={e=>change(row.grade,{language:e.target.value as SubjectOffering['language']})}>
              {Object.entries(languageOptions).map(([id,label])=><option key={id} value={id}>{label}</option>)}
            </select></label>
            {(['theory','practical'] as const).map(key=><label key={key}><span>{key==='theory'?'Theory':'Practical'} %</span>
              <input type="number" min={0} max={100} step={1} inputMode="numeric" required aria-label={row.grade+' '+key+' percentage'}
                value={row[key]} onChange={e=>changeWeight(row.grade,key,e.target.value)}/>
            </label>)}
          </div>)}
        </div>}
      </>}
      {error&&<p className="academic-error" role={code||stale?'alert':'status'}>{error}</p>}
      <div className="subject-editor-footer">
        {initial&&!reset&&<button type="button" className="academic-quiet" onClick={()=>setReset(true)}>Reset settings</button>}
        <button type="button" className="button" onClick={()=>reset?setReset(false):onClose()}>{reset?'Go back':'Cancel'}</button>
        <button className="button primary" type="submit" disabled={!!error}>{reset?'Reset settings':'Apply to draft'}</button>
      </div>
    </form>
  </Modal>;
}
