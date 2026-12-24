declare global {}

// Svelte's own list does not have it yet.
declare module 'svelte/elements' {
  export interface AriaAttributes {
    'aria-description'?: string | undefined | null;
  }
}

export {};
