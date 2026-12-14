'use client';

import Link from 'next/link';
import {
  AlertTriangle, ArrowUpRight, BookOpen, BriefcaseBusiness, Building2, BusFront, CalendarCheck, CheckCircle2, ChevronRight,
  ClipboardCheck, Clock3, FileCheck2, FileClock, GraduationCap, Inbox, ListChecks, Mail, Monitor, Presentation,
  Route, UsersRound, WalletCards, type LucideIcon,
} from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import {DashIcon} from './dashboard-icons';

/*
 * Shared in-app patterns (see docs/DESIGN-SYSTEM.md, "app" family).
 * One summary strip, one section/panel heading, Settings-style inset lists and the four states.
 * Styles live in workspace-patterns.css under the `app-` prefix.
 */

export type MetricTone = 'neutral' | 'good' | 'warning' | 'critical';
export type Metric = { label: string; value: ReactNode; note?: ReactNode; icon?: string; href?: string; tone?: MetricTone };

const metricSymbols: Record<string,LucideIcon> = {
  Campuses: Building2, 'Assigned campuses': Building2, Departments: Building2,
  'Assigned classes': Presentation, Classes: Presentation, 'Classes today': Presentation,
  'Open tasks': ListChecks, 'Open work': ListChecks, 'Overdue tasks': Clock3, 'Work to review': ListChecks,
  Students: GraduationCap, 'Active staff': UsersRound, 'Academic year': CalendarCheck,
  'Attendance today': ClipboardCheck, 'Attendance this month': CalendarCheck, 'Attendance this year': CalendarCheck,
  'Attendance to submit': ClipboardCheck, 'Periods today': Clock3, Homework: BookOpen,
  'Devices in service': Monitor, 'Needs repair': AlertTriangle, 'Open tickets': Inbox,
  'Sessions today': CalendarCheck, 'Pending follow-ups': Clock3, 'New referrals': Inbox,
  'Visits today': UsersRound, 'Pending parent callbacks': Clock3, 'Students with active care alerts': AlertTriangle,
  'Verified emergency contact': CheckCircle2, 'Titles in catalogue': BookOpen, 'Copies on loan': BookOpen,
  'Open enquiries': Inbox, 'Applications in progress': ListChecks, 'Collected today': WalletCards,
  'Collected this month': WalletCards, 'Visitors on site': UsersRound, 'Mail follow-ups open': Mail,
  'Mail follow-ups overdue': Clock3, 'Upcoming exams': CalendarCheck, 'Exams still in draft': FileClock,
  'Report cards awaiting approval': FileClock, 'Report cards published': FileCheck2,
  'Active routes': Route, 'Active vehicles': BusFront, 'Trips today': CalendarCheck, 'Open incidents': AlertTriangle,
  'Open vacancies': BriefcaseBusiness, 'Onboarding in progress': UsersRound, 'Pending leave requests': CalendarCheck,
};

/** Links live inside the term so the definition list stays valid. CSS expands the hit target. */
export function SummaryStrip({ entries, label }: { entries: Metric[]; label?: string }) {
  const longNumbers = entries.some(({value}) => typeof value === 'string' && value.length > 8 && !/[A-Za-z]{3}/.test(value));
  return <dl className="app-metrics app-summary-strip" aria-label={label} data-count={entries.length}>{entries.map((entry,index) => {
    const Icon = Object.hasOwn(metricSymbols, entry.label) ? metricSymbols[entry.label]
      : entry.tone === 'warning' || entry.tone === 'critical' ? AlertTriangle : [ClipboardCheck, CalendarCheck, Clock3, ListChecks][index % 4];
    const MetricLink = entry.href?.startsWith('#') ? 'a' : Link;
    const text = longNumbers || (typeof entry.value === 'string' && /[A-Za-z]{3}/.test(entry.value));
    return <div key={entry.label} data-tone={entry.tone && entry.tone !== 'neutral' ? entry.tone : undefined}>
      <dt>
        {entry.icon ? <DashIcon name={entry.icon} size={17}/> : <Icon size={17} aria-hidden="true"/>}
        {entry.href ? <MetricLink className="app-strip-link" href={entry.href}>
          {entry.label}<ArrowUpRight className="app-strip-chevron" size={15} aria-hidden="true"/>
        </MetricLink> : entry.label}
      </dt>
      <dd data-text={text || undefined}>{entry.value}</dd>
      {entry.note && <dd className="app-metric-note">{entry.note}</dd>}
    </div>;
  })}</dl>;
}

/** @deprecated name kept for existing screens; renders the summary strip. */
export const Metrics = SummaryStrip;

/** Panel with the one app heading style (17px / 650). `plain` drops the surface for open compositions. */
export function AppSection({ title, description, actions, children, id, variant = 'card', className = '', headingLevel = 2 }: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  id?: string;
  variant?: 'card' | 'plain';
  className?: string;
  headingLevel?: 2 | 3;
}) {
  const Heading = headingLevel === 3 ? 'h3' : 'h2';
  const headingId = id ? `${id}-title` : undefined;
  return <section id={id} className={`app-section ${className}`} data-variant={variant} aria-labelledby={headingId}>
    <header className="app-section-head">
      <div><Heading id={headingId}>{title}</Heading>{description && <p>{description}</p>}</div>
      {actions && <div className="app-section-actions">{actions}</div>}
    </header>
    {children !== undefined && <div className="app-section-body">{children}</div>}
  </section>;
}

/** Back-compat panel used by older summary screens; now shares the AppSection heading. */
export function DataPanel({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return <section className="app-data-panel"><header><h2>{title}</h2>{action}</header>{children}</section>;
}

/** Settings-style grouped inset list. */
export function InsetList({ children, label }: { children: ReactNode; label?: string }) {
  return <ul className="app-inset-list" aria-label={label}>{children}</ul>;
}

export function InsetRow({ icon, title, detail, value, href, onClick }: {
  icon?: ReactNode;
  title: ReactNode;
  detail?: ReactNode;
  value?: ReactNode;
  href?: string;
  onClick?: () => void;
}) {
  const body = <>
    {icon && <span className="app-inset-icon" aria-hidden="true">{icon}</span>}
    <span className="app-inset-text"><strong>{title}</strong>{detail && <small>{detail}</small>}</span>
    {value !== undefined && <span className="app-inset-value">{value}</span>}
    {(href || onClick) && <ChevronRight className="app-inset-chevron" size={15} aria-hidden="true"/>}
  </>;
  return <li>{href ? <Link className="app-inset-row" href={href}>{body}</Link>
    : onClick ? <button type="button" className="app-inset-row" onClick={onClick}>{body}</button>
    : <div className="app-inset-row">{body}</div>}</li>;
}

/** Empty state: one icon, a 17px title, one sentence, at most one action. */
export function AppEmpty({ icon: Icon = Inbox, title, children, action, compact = false }: {
  icon?: LucideIcon;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  compact?: boolean;
}) {
  return <div className="app-state" data-state="empty" data-compact={compact || undefined}>
    <Icon className="app-state-icon" size={compact ? 20 : 26} strokeWidth={1.6} aria-hidden="true"/>
    <strong>{title}</strong>
    {children && <p>{children}</p>}
    {action && <div className="app-state-action">{action}</div>}
  </div>;
}

/** Error state with an optional retry. Announced to assistive tech. */
export function AppError({ title = 'This section could not load', message, onRetry, compact = true }: {
  title?: string;
  message?: ReactNode;
  onRetry?: () => void;
  compact?: boolean;
}) {
  return <div className="app-state" data-state="error" data-compact={compact || undefined} role="alert">
    <AlertTriangle className="app-state-icon" size={compact ? 20 : 26} strokeWidth={1.6} aria-hidden="true"/>
    <strong>{title}</strong>
    {message && <p>{message}</p>}
    {onRetry && <div className="app-state-action"><button type="button" className="button" onClick={onRetry}>Try again</button></div>}
  </div>;
}

/** Loading: a macOS spinner that appears only after `delay` ms, or a skeleton shaped like the final rows. */
export function AppLoading({ label = 'Loading…', delay = 300, variant = 'spinner', rows = 3 }: {
  label?: string;
  delay?: number;
  variant?: 'spinner' | 'skeleton';
  rows?: number;
}) {
  const [visible, setVisible] = useState(delay <= 0);
  useEffect(() => {
    if (delay <= 0) return;
    const timer = window.setTimeout(() => setVisible(true), delay);
    return () => window.clearTimeout(timer);
  }, [delay]);
  if (variant === 'skeleton') return <div className="app-skeleton" role="status" aria-busy="true">
    <span className="app-sr-only">{label}</span>
    {Array.from({ length: rows }, (_, index) => <div key={index} aria-hidden="true"><i/><i/></div>)}
  </div>;
  return <div className="app-state app-loading" data-state="loading" data-compact role="status" data-visible={visible || undefined}>
    <span className="app-spinner" aria-hidden="true">{Array.from({ length: 8 }, (_, index) => <i key={index}/>)}</span>
    <span className="app-loading-label">{label}</span>
  </div>;
}

/** Transient success confirmation. Render it with the latest message; it hides itself after `duration`. */
export function AppToast({ message, duration = 3200, onDone }: { message?: string; duration?: number; onDone?: () => void }) {
  const [shown, setShown] = useState<string>();
  const [prev, setPrev] = useState<string>();
  if (message !== prev) { setPrev(message); setShown(message); }
  useEffect(() => {
    if (!shown) return;
    const timer = window.setTimeout(() => { setShown(undefined); onDone?.(); }, duration);
    return () => window.clearTimeout(timer);
  }, [shown, duration, onDone]);
  return <div className="app-toast-region" role="status" aria-live="polite">
    {shown && <div className="app-toast"><CheckCircle2 size={16} aria-hidden="true"/><span>{shown}</span></div>}
  </div>;
}
