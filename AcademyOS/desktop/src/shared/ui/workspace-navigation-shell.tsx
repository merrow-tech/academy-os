'use client';

import Link from 'next/link';
import {usePathname} from 'next/navigation';
import {ChevronDown, ChevronRight, Menu, PanelLeft, Search, type LucideIcon} from 'lucide-react';
import {useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode} from 'react';
import {Brand} from './brand';
import {Modal} from './primitives';
import {useTheme} from './theme-toggle';
import {AppearanceSwitch, HistoryControls} from './mac-chrome';
import {WorkspaceLinkStatus} from './workspace-link-status';
import {nameInitials} from '@/shared/lib/initials';
import './workspace-navigation-shell.css';

export type NavigationItem = {
  id:string;
  label:string;
  href:string;
  icon:LucideIcon;
  badge?:number;
};

export type NavigationGroup = {label?:string; items:readonly NavigationItem[]};

const mobileQuery = '(width < 768px)';
function subscribeViewport(update:()=>void) {
  const query = matchMedia(mobileQuery);
  query.addEventListener('change', update);
  return () => query.removeEventListener('change', update);
}

/** Path-routed macOS window used by the director workspace. Shares its chrome with ApplicationShell. */
export function WorkspaceNavigationShell({label,school,year,groups,avatar,account,theme,children,embeddedHref,brandHref='/'}:{
  label:string;
  school:string;
  year:string;
  groups:readonly NavigationGroup[];
  avatar:ReactNode;
  account:ReactNode;
  theme:'light'|'dark';
  children:ReactNode;
  embeddedHref?:string;
  brandHref?:string;
}) {
  const pathname = usePathname();
  const embedded = embeddedHref !== undefined;
  const currentHref = embeddedHref ?? pathname;
  const sidebarId = useId();
  const contentId = embedded ? sidebarId+'-content' : 'workspace-content';
  const root = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLButtonElement>(null);
  const nav = useRef<HTMLElement>(null);
  const content = useRef<HTMLElement>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  const accountButton = useRef<HTMLButtonElement>(null);
  const {toggleTheme} = useTheme();
  const mobile = useSyncExternalStore(subscribeViewport, ()=>matchMedia(mobileQuery).matches, ()=>false);
  const [collapsed,setCollapsed] = useState(false);
  const [folded,setFolded] = useState<string[]>([]);
  const [drawer,setDrawer] = useState(false);
  const [dialog,setDialog] = useState<'search'|'account'>();
  const [query,setQuery] = useState('');
  const open = mobile && drawer;
  const group = groups.find(entry=>entry.items.some(item=>item.href===currentHref));
  const active = group?.items.find(item=>item.href===currentHref);
  const activeGroup = group?.label;
  const results = groups.flatMap(entry=>entry.items).filter(item=>item.label.toLowerCase().includes(query.trim().toLowerCase()));
  const initials = nameInitials(school);
  const Content = embedded ? 'section' : 'main';
  const NavLink = embedded ? 'a' : Link;
  const navLinkProps = embedded ? {} : {scroll:false,prefetch:false};

  useEffect(()=>{
    content.current?.scrollTo(0,0);
    // A search result or browser history can take us into a closed section.
    if (activeGroup) setFolded(previous=>previous.includes(activeGroup)
      ?previous.filter(key=>key!==activeGroup):previous);
  },[currentHref,activeGroup]);

  useEffect(()=>{
    const rail=nav.current;
    if (!rail || (mobile?!open:collapsed)) return;
    const current=rail.querySelector<HTMLElement>('[aria-current="page"]');
    const target=current?.closest('[hidden]') ? rail.querySelector<HTMLElement>('[data-current] button') : current;
    if (!target) return;
    if (open) target.focus({preventScroll:true});
    const row=target.getBoundingClientRect();
    const bounds=rail.getBoundingClientRect();
    if (row.top<bounds.top || row.bottom>bounds.bottom) rail.scrollTop+=row.top-bounds.top-40;
  },[open,mobile,collapsed,currentHref]);

  useEffect(()=>{
    function shortcut(event:KeyboardEvent) {
      if (event.defaultPrevented) return;
      if (open && event.key==='Escape') { event.preventDefault(); closeDrawer(); return; }
      if (embedded && !root.current?.contains(document.activeElement)) return;
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase()!=='k' || open) return;
      event.preventDefault();
      setQuery('');
      setDialog('search');
    }
    window.addEventListener('keydown',shortcut);
    return ()=>window.removeEventListener('keydown',shortcut);
  },[open,embedded]);

  function closeDrawer() {
    setDrawer(false);
    menu.current?.focus({preventScroll:true});
  }
  function toggleSidebar() {
    if (mobile) setDrawer(value=>!value);
    else setCollapsed(value=>!value);
  }

  return <div ref={root} className="app-shell workspace-navigation-shell workspace-ui" data-theme={theme} data-sidebar-collapsed={collapsed} data-sidebar-open={open}>
    <a href={'#'+contentId} className="skip-link" inert={open} onClick={embedded?event=>{
      event.preventDefault();
      content.current?.focus();
    }:undefined}>Skip to workspace</a>
    <div className="mac-window" data-has-nav="true">
      {open && <button type="button" className="app-nav-scrim" aria-label="Dismiss workspace navigation" tabIndex={-1} onClick={closeDrawer}/>}
      <aside id={sidebarId} className="app-sidebar" aria-label={`${label} sidebar`}>
        <div className="mac-sidebar-titlebar">
          <span className="app-institution mac-account" title={school}><span className="app-school-initials" aria-hidden="true">{initials}</span><span className="app-school-name">{school}</span></span>
          <button type="button" className="mac-tool-button mac-sidebar-toggle" aria-label={mobile?'Close sidebar':'Hide sidebar'} aria-controls={sidebarId}
            aria-expanded={mobile?open:!collapsed} onClick={toggleSidebar}><PanelLeft size={17} strokeWidth={1.8}/></button>
        </div>
        <nav ref={nav} className="mac-source-list" aria-label={label}>
          {groups.map((entry,index)=>{
            const key=entry.label??entry.items[0].id;
            const groupId=sidebarId+'-group-'+index;
            const expanded=!entry.label || !folded.includes(key);
            return <div className="mac-source-group" key={key} data-current={entry===group||undefined}>
              {entry.label && <h2 className="wn-group-label" id={groupId}>
                <button type="button" className="app-sidebar-group" aria-expanded={expanded} aria-controls={groupId+'-links'}
                  onClick={()=>setFolded(previous=>expanded?[...previous,key]:previous.filter(item=>item!==key))}>
                  <span>{entry.label}</span><ChevronDown size={13} aria-hidden="true"/>
                </button>
              </h2>}
              <ul className="app-sidebar-links" id={groupId+'-links'} hidden={!expanded} aria-labelledby={entry.label?groupId:undefined}>
                {entry.items.map(item=>{
                  const Icon = item.icon;
                  return <li key={item.id}><NavLink href={item.href} className="wn-link" aria-label={item.label}
                    aria-describedby={item.badge!==undefined?sidebarId+'-'+item.id+'-badge':undefined}
                    aria-current={item.href===currentHref?'page':undefined} {...navLinkProps}
                    onClick={()=>{if (open) closeDrawer()}}>
                    <Icon size={17} strokeWidth={1.75} aria-hidden="true"/>
                    <span>{item.label}</span>
                    {!embedded && <WorkspaceLinkStatus/>}
                    {item.badge!==undefined && <small aria-hidden="true">{item.badge>99?'99+':item.badge}</small>}
                    {item.badge!==undefined && <span id={sidebarId+'-'+item.id+'-badge'} className="wn-sr">{item.badge} pending</span>}
                  </NavLink></li>;
                })}
              </ul>
            </div>;
          })}
        </nav>
        <div className="app-drawer-actions"><div>{year}</div></div>
        <div className="app-sidebar-footer">
          <Brand compact href={brandHref}/>
          <AppearanceSwitch theme={theme} onToggle={toggleTheme}/>
        </div>
      </aside>
      <div className="app-workspace" inert={open}>
        <header className="app-topbar mac-toolbar">
          <div className="app-top-start">
            <button ref={menu} type="button" className="mac-tool-button app-nav-toggle" aria-controls={sidebarId}
              aria-expanded={mobile?open:!collapsed} aria-label={mobile?'Open sidebar':'Show sidebar'} onClick={toggleSidebar}>
              {mobile?<Menu size={18} strokeWidth={1.8}/>:<PanelLeft size={17} strokeWidth={1.8}/>}
            </button>
            <HistoryControls/>
            <div className="mac-toolbar-title">
              <strong>{active?.label ?? label}</strong>
              {active && <span>{group?.label ?? label}</span>}
            </div>
          </div>
          <button ref={searchButton} type="button" className="wn-search" aria-label="Search school pages" aria-haspopup="dialog"
            onClick={()=>{setQuery('');setDialog('search')}}><Search size={15} aria-hidden="true"/><span>Search school pages</span><kbd>⌘K</kbd></button>
          <div className="app-top-actions">
            <span className="app-session">{year}</span>
            <button ref={accountButton} type="button" className="app-icon-button app-avatar" title="Profile" aria-label="Your account" aria-haspopup="dialog" aria-expanded={dialog==='account'}
              onClick={()=>setDialog('account')}>{avatar}</button>
          </div>
        </header>
        <Content id={contentId} className="app-content-scroll wn-main" ref={content} tabIndex={-1} aria-label={embedded?label:undefined}>
          <div className="app-content wn-content">{children}</div>
        </Content>
      </div>
    </div>
    {dialog==='account' && <Modal title="My profile" eyebrow="" className="account-profile-dialog" mobileSheet
      returnFocus={accountButton} closeOnBackdrop={false} onClose={()=>setDialog(undefined)}>
      {account}
    </Modal>}
    {dialog==='search' && <Modal title="Search school pages" eyebrow="" className="wn-search-dialog" returnFocus={searchButton} onClose={()=>setDialog(undefined)}>
      <div className="modal-body">
        <input className="wn-input" type="search" aria-label="Find a page" placeholder="Find a page" value={query} onChange={event=>setQuery(event.target.value)}/>
        <div className="wn-search-results">{results.map(item=><NavLink href={item.href} key={item.id} onClick={()=>setDialog(undefined)}>
          <item.icon size={17} aria-hidden="true"/>{item.label}<ChevronRight size={15} aria-hidden="true"/>
        </NavLink>)}</div>
        {!results.length && <p role="status">No matching pages.</p>}
      </div>
    </Modal>}
  </div>;
}
