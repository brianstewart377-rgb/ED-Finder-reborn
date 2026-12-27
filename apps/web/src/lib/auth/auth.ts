import { derived, get, writable, type Readable } from 'svelte/store';
import { browser } from '$app/environment';
import {
  authLogout,
  claimOwner,
  frontierLoginUrl,
  getAuthSession,
} from '$lib/api/client';
import { begin, forget } from '$lib/api/pulse';
import { showingFor, whenSomebodyElse } from '$lib/api/shown-for';
import { adminToken } from '$lib/persistence/stores';
import { forgetInvite, keptInvite, signInWithInvite } from './invite';

export interface AuthUser {
  account_id: string;
  commander_name: string | null;
  /** Every commander the account holds, in a steady order. */
  commander_names?: string[];
  is_owner: boolean;
}
export interface AuthState {
  loading: boolean;
  authenticated: boolean;
  user: AuthUser | null;
  ownerClaimAvailable: boolean;
  error: string | null;
}
export interface AuthApi {
  session: typeof getAuthSession;
  logout: () => ReturnType<typeof getAuthSession>;
  claimOwner: (adminToken: string) => ReturnType<typeof getAuthSession>;
}
export type AuthTokenStore = Pick<typeof adminToken, 'set' | 'clear'>;

const empty: AuthState = {
  loading: false,
  authenticated: false,
  user: null,
  ownerClaimAvailable: false,
  error: null,
};

export function createAuthStore(
  api: AuthApi = { session: getAuthSession, logout: authLogout, claimOwner },
  tokenStore: AuthTokenStore = adminToken,
) {
  const state = writable<AuthState>({ ...empty, loading: browser });
  let operationGeneration = 0;
  const accept = (session: Awaited<ReturnType<AuthApi['session']>>) => {
    showingFor(session.user?.account_id ?? null);
    // Before any page asks: what changes from here on is asked again.
    if (!session.user) forget();
    else if (session.changes) begin(session.user.account_id, session.changes);
    // Somebody is in: an invite this tab still holds has done its work.
    if (session.authenticated) forgetInvite();
    state.set({
      loading: false,
      authenticated: session.authenticated,
      user: session.user
        ? {
            account_id: session.user.account_id,
            commander_name: session.user.commander_name ?? null,
            commander_names: session.user.commander_names ?? [],
            is_owner: session.user.is_owner,
          }
        : null,
      ownerClaimAvailable: session.owner_claim_available ?? false,
      error: null,
    });
  };
  const fail = (error: unknown) =>
    state.set({
      ...empty,
      error: error instanceof Error ? error.message : String(error),
    });
  const reportError = (error: unknown) =>
    state.update((value) => ({
      ...value,
      loading: false,
      error: error instanceof Error ? error.message : String(error),
    }));
  return {
    subscribe: state.subscribe,
    owner: derived(
      state,
      ($state) => $state.user?.is_owner === true,
    ) as Readable<boolean>,
    async bootstrap() {
      const generation = ++operationGeneration;
      state.update((value) => ({ ...value, loading: true, error: null }));
      try {
        const session = await api.session();
        if (generation === operationGeneration) accept(session);
      } catch (error) {
        if (generation === operationGeneration) fail(error);
      }
    },
    /** The same without a word on the page, for one that says already that
     * nobody is there or that the site does not answer: it stays until there is
     * somebody, or an answer. */
    async lookAgain() {
      const generation = operationGeneration;
      const session = await api.session().catch(() => null);
      if (generation !== operationGeneration || !session) return;
      if (session.user || get(state).error) accept(session);
    },
    /** Goes to Frontier, and comes back to `returnTo`: this page, if not said. */
    signIn(returnTo?: string) {
      if (!browser) return;
      // Somebody who came with an invite link needs it, whichever button of
      // the site they press.
      const invite = keptInvite();
      if (invite) {
        void signInWithInvite(invite).then((why) => {
          if (why) location.assign(`/sign-in?why=${why}`);
        });
        return;
      }
      location.assign(
        frontierLoginUrl(
          returnTo ?? `${location.pathname}${location.search}${location.hash}`,
        ),
      );
    },
    async signOut() {
      const generation = ++operationGeneration;
      state.update((value) => ({ ...value, error: null }));
      const tokenClearError = tokenStore.clear()
        ? null
        : new Error('The session token could not be cleared in this browser.');
      try {
        const session = await api.logout();
        if (generation !== operationGeneration) return;
        if (tokenClearError) throw tokenClearError;
        accept(session);
        if (browser && ['/admin', '/operator'].includes(location.pathname))
          location.replace('/');
      } catch (error) {
        const failure = tokenClearError ?? error;
        if (generation === operationGeneration) fail(failure);
        throw failure;
      }
    },
    async claimOwner(token: string) {
      const trimmed = token.trim();
      if (!trimmed) throw new Error('Admin token is required');
      const generation = ++operationGeneration;
      state.update((value) => ({ ...value, error: null }));
      let session: Awaited<ReturnType<AuthApi['claimOwner']>>;
      try {
        session = await api.claimOwner(trimmed);
      } catch (error) {
        // A rejected one-time owner claim does not invalidate the cookie-backed
        // Frontier session that was required to make the attempt.
        if (generation === operationGeneration) reportError(error);
        throw error;
      }
      if (generation !== operationGeneration) return;
      if (!tokenStore.set(trimmed)) {
        accept(session);
        const error = new Error(
          'The owner was linked, but the session token could not be stored in this browser.',
        );
        reportError(error);
        throw error;
      }
      accept(session);
    },
  };
}

export const auth = createAuthStore();

// Another member has signed in in this browser since: who is it? Many requests
// can be refused at once, and one question answers them all.
whenSomebodyElse(() => {
  if (!get(auth).loading) void auth.bootstrap();
});
