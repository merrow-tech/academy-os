'use client';

import {useRouter} from 'next/navigation';
import {useEffect, useState} from 'react';
import {flushSync} from 'react-dom';
import {ChevronLeft, ChevronRight, Moon, Sun} from 'lucide-react';
import './mac-chrome.css';

type NavigationApi = {canGoBack?: boolean; canGoForward?: boolean; addEventListener: (type: string, listener: () => void) => void; removeEventListener: (type: string, listener: () => void) => void};
function navigationApi() { return typeof window === 'undefined' ? undefined : (window as Window & {navigation?: NavigationApi}).navigation; }

/** Toolbar back/forward pair backed by browser history. */
export function HistoryControls() {
  const router = useRouter();
  const [state, setState] = useState({back: true, forward: true});
  useEffect(() => {
    const nav = navigationApi();
    if (!nav || nav.canGoBack === undefined) return;
    // Defer: the event fires while Next is committing a navigation inside an insertion effect.
    const update = () => queueMicrotask(() => setState({back: !!nav.canGoBack, forward: !!nav.canGoForward}));
    update();
    nav.addEventListener('currententrychange', update);
    return () => nav.removeEventListener('currententrychange', update);
  }, []);
  return <div className="mac-history" role="group" aria-label="History">
    <button type="button" className="mac-tool-button" aria-label="Back" title="Back" disabled={!state.back} onClick={() => router.back()}><ChevronLeft size={18} strokeWidth={2}/></button>
    <button type="button" className="mac-tool-button" aria-label="Forward" title="Forward" disabled={!state.forward} onClick={() => router.forward()}><ChevronRight size={18} strokeWidth={2}/></button>
  </div>;
}

/** Compact macOS-style appearance switch. */
export function AppearanceSwitch({theme, onToggle}: {theme: 'light' | 'dark'; onToggle: () => void}) {
  function toggle() {
    const root = document.documentElement;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || !document.startViewTransition) { onToggle(); return; }
    root.dataset.themeTransition = 'circle-blur-center';
    const transition = document.startViewTransition(() => flushSync(onToggle));
    const cleanup = () => { delete root.dataset.themeTransition; };
    void transition.finished.then(cleanup, cleanup);
  }
  return <button type="button" className="mac-appearance" role="switch" aria-checked={theme === 'dark'} aria-label="Dark appearance" title={theme === 'dark' ? 'Switch to light appearance' : 'Switch to dark appearance'} onClick={toggle}>
    <span className="mac-appearance-option" data-active={theme === 'light'}><Sun size={13} strokeWidth={2.2} aria-hidden="true"/></span>
    <span className="mac-appearance-option" data-active={theme === 'dark'}><Moon size={13} strokeWidth={2.2} aria-hidden="true"/></span>
  </button>;
}
