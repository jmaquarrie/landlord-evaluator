import { randomUUID } from 'node:crypto';
import { ukToday } from '../../../src/lib/ukDate.js';
export const newId = () => randomUUID();
export const today = (now = new Date()) => ukToday(now);
