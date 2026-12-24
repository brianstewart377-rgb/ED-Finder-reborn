// How wide the window is in the page's own letters. The stylesheets have their
// widths in rem, so that somebody who has set larger text in their browser gets
// the page of a narrower window; what is worked out here goes along with them.

/** The window's width in rem. */
export const windowRem = (): number =>
  window.innerWidth /
  (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16);
