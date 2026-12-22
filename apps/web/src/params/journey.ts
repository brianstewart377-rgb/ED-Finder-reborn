import type { ParamMatcher } from '@sveltejs/kit';
import { OLD_ADDRESSES } from '$lib/routing/old-addresses';

const journeys = new Set([...Object.keys(OLD_ADDRESSES), 'review']);

export const match: ParamMatcher = (param) => journeys.has(param);
