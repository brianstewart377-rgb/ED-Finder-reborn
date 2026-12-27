import { look } from '$lib/persistence/stores';
import type { Look } from '$lib/persistence/storage';

/** The two looks, in the order the switch shows them. */
export const LOOKS: ReadonlyArray<{ value: Look; text: string }> = [
  { value: 'steel', text: 'Steel' },
  { value: 'hud', text: 'HUD' },
];

/**
 * Puts the chosen look on the page, and follows it: when it is changed here or
 * in another tab, <html data-look> changes and every token in app.css with it.
 * app.html has already done this once before anything was drawn.
 */
export function wearLook(): () => void {
  look.hydrate();
  return look.subscribe(({ value, hydrated }) => {
    if (!hydrated) return;
    document.documentElement.dataset.look = value;
    const icon = document.querySelector<HTMLLinkElement>('#site-icon');
    if (icon)
      icon.href = icon.href.replace(
        /favicon-(?:steel|hud)/u,
        `favicon-${value}`,
      );
    // The phone's own bar over the page, and an app's title bar.
    const bar = document.querySelector<HTMLMetaElement>('#bar-colour');
    const ground = getComputedStyle(document.documentElement)
      .getPropertyValue('--bg-void')
      .trim();
    if (bar && ground) bar.content = ground;
  });
}
