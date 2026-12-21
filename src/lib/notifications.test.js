import { describe, expect, it } from 'vitest';
import {
  NOTIFICATION_TYPES,
  NOTIFICATION_TYPE_IDS,
  availableNotificationTypes,
  formatNotificationTime,
  normalizeDisabledNotificationTypes,
} from './notifications.js';

describe('notifications helpers', () => {
  it('defines unique notification types including core attention kinds', () => {
    expect(new Set(NOTIFICATION_TYPE_IDS).size).toBe(NOTIFICATION_TYPES.length);
    expect(NOTIFICATION_TYPE_IDS).toContain('task_due');
    expect(NOTIFICATION_TYPE_IDS).toContain('call_action');
    expect(NOTIFICATION_TYPE_IDS).toContain('call_transcript');
    expect(NOTIFICATION_TYPE_IDS).toContain('email_urgent');
    expect(NOTIFICATION_TYPE_IDS).toContain('approval');
  });

  it('filters owner-only types for non-owner members', () => {
    const ownerTypes = availableNotificationTypes(true);
    const memberTypes = availableNotificationTypes(false);
    expect(ownerTypes.length).toBe(NOTIFICATION_TYPES.length);
    expect(memberTypes.length).toBeLessThan(ownerTypes.length);
    expect(memberTypes.every((t) => !t.ownerOnly)).toBe(true);
    expect(memberTypes.some((t) => t.id === 'task_due')).toBe(true);
    expect(memberTypes.some((t) => t.id === 'email_urgent')).toBe(false);
  });

  it('normalises disabled notification type lists', () => {
    expect(normalizeDisabledNotificationTypes(['task_due', 'task_due', 'unknown', 42, 'call_transcript'])).toEqual([
      'task_due',
      'call_transcript',
    ]);
    expect(normalizeDisabledNotificationTypes(null)).toEqual([]);
  });

  it('formats recent and older timestamps cleanly', () => {
    const now = Date.parse('2026-12-21T12:00:00.000Z');
    expect(formatNotificationTime('2026-12-21T11:59:40.000Z', now)).toBe('Just now');
    expect(formatNotificationTime('2026-12-21T11:45:00.000Z', now)).toBe('15m ago');
    expect(formatNotificationTime('2026-12-21T09:00:00.000Z', now)).toBe('3h ago');
    expect(formatNotificationTime('2026-12-20T15:30:00.000Z', now)).toContain('Yesterday');
    expect(formatNotificationTime('', now)).toBe('');
  });
});
