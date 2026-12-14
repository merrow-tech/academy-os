'use client';

import {useEffect,useRef,useState,type RefObject} from 'react';
import {Bell,Building2,CalendarDays,Clock3,Mail,School,UsersRound} from 'lucide-react';
import {ActivityTime} from '@/features/school-setup/components/activity-time';
import {Modal} from '@/shared/ui/primitives';

// Older activity records contain only a message. Icons are decorative.
function notificationIcon(message:string) {
  if (/reply hours/i.test(message)) return Clock3;
  if (/invit(ed|ation)/i.test(message)) return Mail;
  if (/\b(campus|campuses)\b/i.test(message)) return Building2;
  if (/\b(people|teacher|staff|assigned|class|student|students)\b/i.test(message)) return UsersRound;
  if (/academic year|calendar|timetable/i.test(message)) return CalendarDays;
  if (/school/i.test(message)) return School;
  return Bell;
}

export function WorkspaceActivityPopup({activity,timezone,seenIds,markSeen,anchor,onClose}:{
  activity:{id:string;text:string;recordedAt?:string}[];
  timezone:string;
  seenIds:string[];
  markSeen:(ids:string[])=>void;
  anchor:RefObject<HTMLButtonElement|null>;
  onClose:()=>void;
}){
  const [seenOnOpen]=useState(()=>new Set(seenIds));
  const newCount=activity.filter(item=>!seenOnOpen.has(item.id)).length;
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
    <Modal title={<>Notifications{newCount>0&&<span className="notification-count" aria-hidden="true">{newCount} new</span>}</>}
      eyebrow="" dialogId="workspace-activity-popup"
      className="workspace-notification-panel workspace-floating-panel" anchor={anchor} returnFocus={anchor} workspaceMotion onClose={onClose}>
      <div className="modal-body">
        {activity.length?(
          <ul ref={list} className="workspace-notification-list">
            {activity.map(item=>{
              const isNew=!seenOnOpen.has(item.id);
              const Symbol=notificationIcon(item.text);
              return <li key={item.id} data-activity-id={item.id} data-seen={!isNew}>
                <span className="notification-symbol" aria-hidden="true"><Symbol size={17} strokeWidth={1.8}/></span>
                <div>
                  <p>{item.text}</p>
                  <ActivityTime at={item.recordedAt} timezone={timezone}/>
                </div>
                {isNew&&<span className="notification-dot" role="img" aria-label="New"/>}
              </li>;
            })}
          </ul>
        ):<div className="notifications-empty">
          <Bell size={24} aria-hidden="true"/>
          <p>No school updates yet</p>
        </div>}
      </div>
    </Modal>
  );
}
