/** An editor URL is for browser navigation only. Never use it for server API calls. */
export const DEFAULT_WORKFLOW_URL = 'https://192.168.1.152:5678/';

export function workflowUrl(value) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value.trim());
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash)
      return null;
    return url.href;
  } catch {
    return null;
  }
}
