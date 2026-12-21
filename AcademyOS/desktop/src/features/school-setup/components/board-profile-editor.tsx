'use client';

import {useId,useState} from 'react';
import {Plus,Trash2} from 'lucide-react';
import {schoolBoardGroups} from '@/features/account/lib/school-boards';
import {boardProfileError,type BoardProfile,type BoardTemplate} from '../lib/board-profiles';

const stateOptions=schoolBoardGroups[1].options;
const components=['theory','practical','internal'] as const;
const labels={theory:'Theory',practical:'Practical',internal:'Internal'};

function blankTemplate():BoardTemplate {
  return {name:'',maxMarks:100,theory:100,practical:0,internal:0};
}

function newProfile(schoolBoard?:string):BoardProfile {
  const state=stateOptions.find(([code])=>code===schoolBoard);
  return {
    board:state?'State':schoolBoard==='ICSE'||schoolBoard==='CISCE'?'CISCE':'CBSE',
    stateBoard:state&&state[0]!=='State board'?state[1]:'',
    passPercent:NaN,attendancePercent:NaN,languages:0,notes:'',templates:[blankTemplate()],
  };
}

type NumberProps={label:string;value:number;onChange:(value:number)=>void;min?:number;max?:number};
function NumberField({label,value,onChange,min=0,max=100}:NumberProps) {
  return <label>{label}
    <input type="number" step={1} inputMode="numeric" required min={min} max={max}
      placeholder={min+'–'+max} value={Number.isFinite(value)?value:''}
      onChange={event=>onChange(event.currentTarget.valueAsNumber)}/>
  </label>;
}

export function BoardEditor({initial,schoolBoard,disabled,onSave,onCancel}:{
  initial?:BoardProfile;schoolBoard?:string;disabled:boolean;onSave:(profile:BoardProfile)=>void;onCancel:()=>void;
}) {
  const [draft,setDraft]=useState(()=>initial??newProfile(schoolBoard));
  const [attempted,setAttempted]=useState(false);
  const optionsId=useId();
  function change(patch:Partial<BoardProfile>) {
    setDraft(prev=>({...prev,...patch}));
  }
  function updateTemplate(index:number,patch:Partial<BoardTemplate>) {
    change({templates:draft.templates.map((t,i)=>i===index?{...t,...patch}:t)});
  }
  const profile:BoardProfile={...draft,notes:draft.notes.trim(),stateBoard:draft.board==='State'?draft.stateBoard.trim():'',
    templates:draft.templates.map(t=>({...t,name:t.name.trim()}))};
  const error=boardProfileError(profile);
  return <form className="bp-edit" onSubmit={event=>{
    event.preventDefault();
    setAttempted(true);
    if (!error&&!disabled) onSave(profile);
  }}>
    <fieldset disabled={disabled}>
      <legend>Curriculum</legend>
      <div className="bp-board-select">
        <label>Board
          <select value={draft.board} onChange={e=>change({board:e.target.value as BoardProfile['board']})}>
            <option value="CBSE">CBSE</option>
            <option value="CISCE">CISCE (ICSE / ISC)</option>
            <option value="State">State Board</option>
          </select>
        </label>
        {draft.board==='State'&&<label>State board name
          <input autoComplete="off" list={optionsId} maxLength={100} minLength={2} required placeholder="Search or enter a board name"
            value={draft.stateBoard} onChange={e=>change({stateBoard:e.target.value})}/>
          <datalist id={optionsId}>{stateOptions.filter(([id])=>id!=='State board').map(([id,label])=>
            <option key={id} value={label}>{id}</option>)}</datalist>
        </label>}
      </div>
      <p>Set your school’s own rules. Changing the board keeps the values below for you to review.</p>
    </fieldset>
    <fieldset disabled={disabled}>
      <legend>Academic rules</legend>
      <div className="bp-fields">
        <NumberField label="Pass mark (%)" value={draft.passPercent} onChange={passPercent=>change({passPercent})}/>
        <NumberField label="Minimum attendance (%)" value={draft.attendancePercent} onChange={attendancePercent=>change({attendancePercent})}/>
        <label>Required languages
          <select value={draft.languages} onChange={e=>change({languages:Number(e.target.value)})}>
            {[0,1,2,3,4,5].map(n=><option key={n} value={n}>{n||'No minimum'}</option>)}
          </select>
        </label>
      </div>
      <label>Additional rules (optional)
        <textarea rows={2} maxLength={1000} placeholder="For example, how the school handles a missed practical"
          value={draft.notes} onChange={e=>change({notes:e.target.value})}/>
      </label>
    </fieldset>
    <fieldset disabled={disabled}>
      <legend>Assessment templates</legend>
      <p>Divide the total marks between theory, practical and internal assessment. Use whole percentages that add up to 100%.</p>
      {draft.templates.map((t,i)=>{
        const total=components.reduce((sum,key)=>sum+t[key],0);
        const invalid=total!==100;
        return <div className="bp-template-editor" role="group" aria-label={'Template '+(i+1)} key={i}>
          <div className="bp-row">
            <strong>Template {i+1}</strong>
            {draft.templates.length>1&&<button type="button" className="bp-remove" aria-label={'Remove template '+(i+1)}
              onClick={()=>change({templates:draft.templates.filter((_,n)=>n!==i)})}>
              <Trash2 size={14} aria-hidden="true"/> Remove
            </button>}
          </div>
          <div className="bp-template-fields">
            <label>Template name<input required maxLength={60} placeholder="e.g. Term exam" value={t.name}
              onChange={e=>updateTemplate(i,{name:e.target.value})}/></label>
            <NumberField label="Total marks" value={t.maxMarks} min={1} max={1000} onChange={maxMarks=>updateTemplate(i,{maxMarks})}/>
            {components.map(key=><NumberField key={key} label={labels[key]+' (%)'} value={t[key]}
              onChange={value=>updateTemplate(i,{[key]:value})}/>)}
          </div>
          <div className="bp-total" data-invalid={invalid} role="status">
            {Number.isFinite(total)?total+'% allocated'+(invalid?' · '+(total<100?'Add ':'Remove ')+Math.abs(100-total)+'%':'')
              :'Enter all three weights, including any zeros.'}
          </div>
        </div>;
      })}
      {draft.templates.length<12&&<button type="button" className="button bp-add"
        onClick={()=>change({templates:[...draft.templates,blankTemplate()]})}><Plus size={15} aria-hidden="true"/>Add template</button>}
    </fieldset>
    {attempted&&error&&<p className="bp-error" role="alert">{error}</p>}
    <div className="bp-actions">
      <button type="button" className="button" onClick={onCancel}>Cancel</button>
      <button type="submit" className="button primary" disabled={disabled||!!(attempted&&error)}>Save draft</button>
    </div>
  </form>;
}
