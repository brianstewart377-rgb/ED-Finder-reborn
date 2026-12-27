// Installing the site as an app. Chrome says once, soon after a page opens,
// that it can be, and has to be asked with what it said then: so that is kept
// from the start (AppShell), for the key on Account.
interface CanInstall extends Event {
  prompt(): Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let offer = $state.raw<CanInstall | null>(null);

export const install = {
  /** The browser has said that a press can install it. */
  get offered() {
    return offer !== null;
  },
  /** Listens for that until what it gives back is called. */
  listen(): () => void {
    const can = (event: Event): void => {
      // Not a bar over the page by itself: Account has the key.
      event.preventDefault();
      offer = event as CanInstall;
    };
    const done = (): void => void (offer = null);
    window.addEventListener('beforeinstallprompt', can);
    window.addEventListener('appinstalled', done);
    return () => {
      window.removeEventListener('beforeinstallprompt', can);
      window.removeEventListener('appinstalled', done);
      offer = null;
    };
  },
  async ask(): Promise<void> {
    const asked = offer;
    // It can be asked once only.
    offer = null;
    await asked?.prompt().catch(() => undefined);
  },
};

const matches = (query: string): boolean =>
  typeof window !== 'undefined' && window.matchMedia?.(query).matches === true;

/** The page is open as an app already. */
export const isApp = (): boolean => matches('(display-mode: standalone)');
/** A phone or a tablet: its screen goes dark, a monitor's does not. */
export const isTouch = (): boolean => matches('(pointer: coarse)');
/** An iPhone or iPad, where only the Share menu can do it. */
export const isApple = (): boolean =>
  typeof navigator !== 'undefined' && 'standalone' in navigator && isTouch();
