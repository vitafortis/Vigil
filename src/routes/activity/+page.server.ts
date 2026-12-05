import { listActivity, recentEvents } from '#lib/server/store.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = () => ({ events: recentEvents(300), activity: listActivity(300) });
