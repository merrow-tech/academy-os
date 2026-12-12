'use client';

import {useEffect, useRef, useState} from 'react';

type Section = {id: string; target: string};

/** Keep in-page registers mounted, including open forms and unsaved edits.
 * Several registers can share a row, and the sidebar order can differ from the page. */
export function useSectionNavigation(links: Section[]) {
  const scroller = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(links[0].id);
  const targets = links.map(link => link.target).join(' ');
  const ids = links.map(link => link.id).join(' ');

  useEffect(() => {
    const pane = scroller.current;
    if (!pane) return;
    const sections = targets.split(' ');
    const keys = ids.split(' ');
    let frame = 0;
    function track() {
      frame = 0;
      if (!pane) return;
      const bounds = pane.getBoundingClientRect();
      // Keep a selected short register active when it cannot scroll any further.
      if (pane.scrollTop > 0 && pane.scrollTop + pane.clientHeight >= pane.scrollHeight - 2) return;
      let top = -Infinity;
      let candidates: string[] = [];
      sections.forEach((target, index) => {
        const panel = document.getElementById(target);
        if (!panel || !pane.contains(panel)) return;
        const rect = panel.getBoundingClientRect();
        if (!rect.height || rect.top > bounds.top + 60 || rect.bottom <= bounds.top) return;
        if (rect.top > top + 1) {
          top = rect.top;
          candidates = [keys[index]];
        } else if (Math.abs(rect.top - top) <= 1) candidates.push(keys[index]);
      });
      setActive(previous => pane.scrollTop <= 1 ? keys[0] :
        candidates.includes(previous) ? previous : candidates[0] ?? previous);
    }
    function queue() { if (!frame) frame = requestAnimationFrame(track); }
    pane.addEventListener('scroll', queue, {passive: true});
    queue();
    return () => { pane.removeEventListener('scroll', queue); cancelAnimationFrame(frame); };
  }, [targets, ids]);

  function jump({id, target}: Section) {
    const pane = scroller.current;
    const panel = document.getElementById(target);
    if (!pane || !panel || !pane.contains(panel)) return;
    setActive(id);
    // scrollIntoView can also move the outer window and hide its toolbar.
    const inset = parseFloat(getComputedStyle(panel).scrollMarginBlockStart) || 16;
    const top = panel.getBoundingClientRect().top - pane.getBoundingClientRect().top + pane.scrollTop;
    pane.scrollTo({top: id === links[0].id ? 0 : top - inset});
  }

  const target = links.find(link => link.id === active)?.target;
  useEffect(() => {
    const panel = target && document.getElementById(target);
    if (!panel || !scroller.current?.contains(panel)) return;
    panel.setAttribute('data-current-register', '');
    return () => panel.removeAttribute('data-current-register');
  }, [target]);

  return {active, jump, scroller};
}
