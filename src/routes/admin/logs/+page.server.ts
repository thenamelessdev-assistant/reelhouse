import { log } from '#lib/server/log.ts';

export const load = () => ({ entries: log.recent() });
