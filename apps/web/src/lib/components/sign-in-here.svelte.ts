// How many keys on the page sign in, in the cards themselves (SignInKey.svelte). Where
// there is one, the header's does the same and is quiet: a page has one orange key.
let keys = $state(0);

export const signInHere = {
  get isOnPage(): boolean {
    return keys > 0;
  },
  /** While the key is there; what it gives back takes it off again. */
  put(): () => void {
    keys += 1;
    return () => (keys -= 1);
  },
};
