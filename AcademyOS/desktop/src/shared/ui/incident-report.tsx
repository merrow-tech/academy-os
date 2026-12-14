import type {LucideIcon} from 'lucide-react';
import type {ReactNode} from 'react';
import './incident-report.css';

export function IncidentFact({icon:Icon,label,children}:{icon:LucideIcon;label:string;children:ReactNode}) {
  return <div className="incident-fact">
    <dt><Icon aria-hidden="true" size={15} strokeWidth={1.8}/>{label}</dt>
    <dd>{children}</dd>
  </div>;
}

export function IncidentHeading({icon:Icon,title,urgent,children}:{
  icon:LucideIcon;title:string;urgent?:boolean;children?:ReactNode;
}) {
  return <header className="incident-heading" data-urgent={urgent}>
    <span className="incident-symbol"><Icon size={21} strokeWidth={1.8} aria-hidden="true"/></span>
    <h3>{title}</h3>
    {children}
  </header>;
}
