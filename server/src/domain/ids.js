import { randomUUID } from 'node:crypto';
export const newId = () => randomUUID();
export const today = () => new Date().toISOString().slice(0, 10);
