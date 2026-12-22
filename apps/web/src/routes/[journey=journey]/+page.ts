import { redirect } from '@sveltejs/kit';
import { newAddress } from '$lib/routing/old-addresses';
import type { PageLoad } from './$types';

export const prerender = false;
export const ssr = false;

/**
 * An old address goes to its new one before anything is drawn, and takes its
 * place in the browser's history. SvelteKit gives a load no hash, so that is
 * read from the address bar, when it is this address that is in it.
 */
export const load: PageLoad = ({ params, url }) => {
  const hash = location.pathname === url.pathname ? location.hash : '';
  const destination = newAddress(params.journey, url.search, hash);
  if (destination) redirect(307, destination);
};
