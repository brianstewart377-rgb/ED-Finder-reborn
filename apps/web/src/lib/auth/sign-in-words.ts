// What the sign-in page says, for each thing that can have stopped a sign-in.
// The API sends the browser there with one of these short words
// (apps/api/src/edfinder_api/sign_in_page.py); a test keeps the two lists the same.

export interface SignInWords {
  title: string;
  /** What happened, and what to do next. */
  said: string;
  /** One more thing, for the few it helps. */
  also?: string;
  /** What the button that signs in says; none where signing in again is no use. */
  again?: string;
}

export const SIGN_IN_WORDS = {
  'took-too-long': {
    title: 'That sign-in took too long',
    said: 'It ran out, or it was opened twice. Nothing was changed.',
    again: 'Try again',
  },
  'said-no': {
    title: 'You said no at Frontier',
    said: 'So nothing was changed.',
    again: 'Try again',
  },
  'frontier-away': {
    title: 'Frontier did not answer',
    said: 'You sign in to ED-Finder through Frontier, and that did not work just now. Try again in a few minutes.',
    again: 'Try again',
  },
  'no-invite': {
    title: 'ED-Finder is for invited players',
    said: 'No ED-Finder account goes with this Frontier account. If you were invited, open the link you were sent and sign in from there.',
    also: 'Already a member with another commander? Sign in as that one, then press “Link another account” on the Account page.',
    again: 'Sign in as another commander',
  },
  'invite-gone': {
    // Most who see this are members who come back by the link in their chat.
    title: 'This invite no longer works',
    said: 'It lets one person in, once. If that was you, you need it no more: just sign in. If not, ask for a new one.',
    again: 'Sign in with Frontier',
  },
  stopped: {
    title: 'Your access to ED-Finder was stopped',
    said: 'Nothing of yours was deleted. Ask the person who invited you about it.',
  },
  unlinked: {
    title: 'This Frontier account was unlinked',
    said: 'Sign in with your other Frontier account, then press “Link another account” on the Account page to use this one again.',
    again: 'Sign in with the other one',
  },
  'own-account': {
    title: 'That commander has an ED-Finder account already',
    said: 'It is in use on its own, and two accounts are never put together, so nothing was changed. You can go on using both: sign out, then sign in as the commander you want.',
  },
  'own-account-empty': {
    title: 'That commander has an empty ED-Finder account',
    said: 'It was made when they signed in here once, and nothing is kept on it. You can bring the commander to this account. The empty one is then closed.',
    also: 'You sign in at Frontier once more, as that commander.',
  },
  'commander-elsewhere': {
    title: 'This commander belongs to another ED-Finder account',
    said: 'That account signs in with another Frontier login. Sign in with the one you used before.',
    also: 'If you cannot do that any more, ask the person who invited you.',
    again: 'Sign in with the other one',
  },
  busy: {
    title: 'Too many tries',
    said: 'Wait a minute, then try again.',
    again: 'Try again',
  },
  'not-ready': {
    title: 'ED-Finder cannot sign anybody in just now',
    said: 'Try again in a few minutes.',
    again: 'Try again',
  },
  'went-wrong': {
    title: 'Something went wrong on our side',
    said: 'Nothing was changed. Try again in a minute.',
    again: 'Try again',
  },
} as const satisfies Record<string, SignInWords>;

export type SignInWhy = keyof typeof SIGN_IN_WORDS;

/** The page's own word for what an address says; anything else is "went wrong". */
export function whyFrom(value: string | null): SignInWhy {
  return value !== null && Object.hasOwn(SIGN_IN_WORDS, value)
    ? (value as SignInWhy)
    : 'went-wrong';
}

/** The page to go back to, if an address names one of this site's own;
 *  otherwise Home. Never another site's, and never the page itself. */
export function wayBack(value: string | null): string {
  if (!value || !/^\/(?![/\\])/u.test(value)) return '/';
  try {
    const here = 'https://ed-finder.invalid';
    const url = new URL(value, here);
    // Asked again of what it became: "/.//other.site" is tidied to
    // "//other.site", which is another site.
    if (
      url.origin !== here ||
      url.pathname.startsWith('//') ||
      url.pathname === '/sign-in'
    )
      return '/';
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return '/';
  }
}
