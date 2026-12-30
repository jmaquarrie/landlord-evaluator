import { describe, expect, it } from 'vitest';
import {
  expandChangedTopics,
  readTopicsForApiPath,
  shouldReloadForTopics,
  topicForApiPath,
  topicsFromLiveEvent,
} from './liveTopics.js';

describe('liveTopics', () => {
  it('classifies mutating API paths and ignores noisy/read-only POST endpoints', () => {
    expect(topicForApiPath('/api/email/123', 'PATCH')).toEqual({ type: 'email', resource: 'email' });
    expect(topicForApiPath('/api/whatsapp/messages', 'POST')).toEqual({ type: 'whatsapp', resource: 'whatsapp' });
    expect(topicForApiPath('/api/calls/c1/task', 'POST')).toEqual({ type: 'call', resource: 'calls' });
    expect(topicForApiPath('/api/direct-calls', 'POST')).toEqual({ type: 'call', resource: 'calls' });
    expect(topicForApiPath('/api/approvals/a1/decide', 'POST')).toEqual({ type: 'approval', resource: 'approvals' });
    expect(topicForApiPath('/api/properties/p1', 'PATCH')).toEqual({ type: 'record', resource: 'properties' });
    expect(topicForApiPath('/api/properties/p1/floor-plan/tasks', 'POST')).toEqual({ type: 'record', resource: 'properties' });
    expect(topicForApiPath('/api/tasks', 'POST')).toEqual({ type: 'record', resource: 'tasks' });

    // Ignored noisy/read-only endpoints (prevents loops and wasted refreshes)
    expect(topicForApiPath('/api/logs', 'POST')).toBeNull();
    expect(topicForApiPath('/api/auth/login', 'POST')).toBeNull();
    expect(topicForApiPath('/api/chat/ask', 'POST')).toBeNull();
    expect(topicForApiPath('/api/recipes/r1/summary', 'POST')).toBeNull();
    expect(topicForApiPath('/api/recipes/r1/dry-run', 'POST')).toBeNull();
    expect(topicForApiPath('/api/deals/d1/preview', 'POST')).toBeNull();
    expect(topicForApiPath('/api/report-builder/run', 'POST')).toBeNull();
    expect(topicForApiPath('/api/email/capture-contact', 'POST')).toBeNull();
  });

  it('extracts read topics for GET paths including summary/counts endpoints', () => {
    expect(readTopicsForApiPath('/api/email/counts')).toEqual(['email', 'inbox-counts']);
    expect(readTopicsForApiPath('/api/calls/summary')).toEqual(['calls', 'inbox-counts']);
    expect(readTopicsForApiPath('/api/today/boxes')).toEqual(['today']);
    expect(readTopicsForApiPath('/api/reports/pnl')).toEqual(['reports']);
    expect(readTopicsForApiPath('/api/properties/p1/log')).toEqual(['properties', 'activity']);
    expect(readTopicsForApiPath('/api/health')).toEqual([]);
  });

  it('normalizes incoming SSE events into topic keys', () => {
    expect(topicsFromLiveEvent('email', { id: 'e1' })).toEqual(['email']);
    expect(topicsFromLiveEvent('whatsapp', { id: 'w1' })).toEqual(['whatsapp']);
    expect(topicsFromLiveEvent('call', { id: 'c1' })).toEqual(['calls']);
    expect(topicsFromLiveEvent('record', { resource: 'tenancies', id: 't1' })).toEqual(['tenancies']);
    expect(topicsFromLiveEvent('approval', { id: 'a1' })).toEqual(['approvals']);
  });

  it('expands cross-topic dependencies without over-invalidating unrelated views', () => {
    const emailChanged = expandChangedTopics(['email']);
    expect(shouldReloadForTopics(new Set(['email']), emailChanged)).toBe(true);
    expect(shouldReloadForTopics(new Set(['inbox-counts']), emailChanged)).toBe(true);
    expect(shouldReloadForTopics(new Set(['notifications']), emailChanged)).toBe(true);
    expect(shouldReloadForTopics(new Set(['today']), emailChanged)).toBe(true);
    expect(shouldReloadForTopics(new Set(['contacts']), emailChanged)).toBe(false);
    expect(shouldReloadForTopics(new Set(['reports']), emailChanged)).toBe(false);

    const tenancyChanged = expandChangedTopics(['tenancies']);
    expect(shouldReloadForTopics(new Set(['properties']), tenancyChanged)).toBe(true);
    expect(shouldReloadForTopics(new Set(['rent-ledger']), tenancyChanged)).toBe(true);
    expect(shouldReloadForTopics(new Set(['reports']), tenancyChanged)).toBe(true);
    expect(shouldReloadForTopics(new Set(['whatsapp']), tenancyChanged)).toBe(false);

    // Wildcard (e.g. import / wake from sleep) reloads any tracked view, never empty ones
    const allChanged = expandChangedTopics(['*']);
    expect(shouldReloadForTopics(new Set(['contacts']), allChanged)).toBe(true);
    expect(shouldReloadForTopics(new Set([]), allChanged)).toBe(false);
  });
});
