// The way to late-code.ts, for late-parts.ts. SvelteKit names the styles of
// what a page can fetch in the page's own file, and the browser then waits for
// them before it draws; it does not look one step further.
export const lateCode = () => import('./late-code');
