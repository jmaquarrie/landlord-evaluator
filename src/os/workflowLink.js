// Every link to Workflows opens the n8n editor in its own tab (F-421). n8n refuses to be shown inside
// another page unless its server is set up for it, and its sign-in cookie is blocked there too.
import { useEffect } from 'react';
import { DEFAULT_WORKFLOW_URL, workflowUrl } from '../lib/workflowUrl.js';
import { api } from './api.js';

export const WORKFLOWS = '#/workflows';
const CHANGED = 'workflows:address';
/** Tells the menus that Settings has a new address. */
export const tellWorkflowAddress = (url) => window.dispatchEvent(new CustomEvent(CHANGED, { detail: url }));
export const loadWorkflowAddress = async () => workflowUrl((await api.get('/api/config/settings')).workflows?.url) || DEFAULT_WORKFLOW_URL;

/** The address is read once, ahead of the click: a browser only lets a click open a tab straight away. */
export function useWorkflowLinks(on) {
  useEffect(() => {
    if (!on) return undefined;
    let url = null;
    let stopped = false;
    loadWorkflowAddress().then((found) => { if (!stopped) url ||= found; }).catch(() => {}); // the Workflows page has a button instead
    const changed = (e) => { url = e.detail; };
    const click = (e) => {
      const link = e.target.closest?.(`a[href="${WORKFLOWS}"]`);
      if (!link || !url) return;
      e.preventDefault();
      window.open(url, '_blank', 'noopener,noreferrer');
    };
    window.addEventListener(CHANGED, changed);
    document.addEventListener('click', click);
    return () => { stopped = true; window.removeEventListener(CHANGED, changed); document.removeEventListener('click', click); };
  }, [on]);
}
