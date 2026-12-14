'use client';

import {useEffect,useRef,useState,type RefObject} from 'react';
import {ActivityTime} from '@/features/school-setup/components/activity-time';
import {Modal} from '@/shared/ui/primitives';

export function WorkspaceActivityPopup({activity,timezone,seenIds,markSeen,anchor,onClose}:{
  activity:{id:string;text:string;recordedAt?:string}[];
  timezone:string;
  seenIds:string[];
  markSeen:(ids:string[])=>void;
  anchor:RefObject<HTMLButtonElement|null>;
  onClose:()=>void;
}){
  const [seenOnOpen]=useState(()=>new Set(seenIds));
  const list=useRef<HTMLUListElement>(null);

  useEffect(()=>{
    if(!list.current)return;
    const observer=new IntersectionObserver(entries=>{
      const visible=entries
        .filter(entry=>entry.isIntersecting&&entry.intersectionRatio>=0.5)
        .map(entry=>(entry.target as HTMLElement).dataset.activityId)
        .filter((id):id is string=>Boolean(id));
      if(visible.length)markSeen(visible);
    },{threshold:0.5});
    list.current.querySelectorAll('[data-activity-id]').forEach(row=>observer.observe(row));
    return ()=>observer.disconnect();
  },[activity,markSeen]);

  return (
    <Modal title="Notifications" eyebrow="" dialogId="workspace-activity-popup"
      className="workspace-notification-panel workspace-floating-panel" anchor={anchor} returnFocus={anchor} workspaceMotion onClose={onClose}>
      <div className="modal-body">
        {activity.length?(
          <ul ref={list} className="workspace-notification-list">
            {activity.map(item=>{
              const isNew=!seenOnOpen.has(item.id);
              return <li key={item.id} data-activity-id={item.id} data-seen={!isNew}>
                <p>{item.text}<ActivityTime at={item.recordedAt} timezone={timezone}/></p>
                {isNew&&<span className="workspace-notification-new">New</span>}
              </li>;
            })}
          </ul>
        ):<p>No school activity yet.</p>}
      </div>
    </Modal>
  );
}
