// What the Mining page showed last, held in memory while the member looks at it on
// the map: it is still there when they come back. Nothing is kept past a reload.
import type { AutocompleteSystem, MiningQuestion } from '$lib/api/client';

export type Asked = MiningQuestion &
  Readonly<{
    /** The commander it was asked for, by their Frontier ID. */
    fid: string | null;
    /** What the place is called that it was asked from. */
    from: string;
    rangeLy: number;
    /** Tons an hour that they typed. */
    rate: number | null;
  }>;

export interface LastLook {
  account: string;
  asked: Asked;
  start: AutocompleteSystem | null;
  /** The system that the page put in the box itself. */
  filled: string | null;
  picked: string | null;
  not: ReadonlySet<string>;
}

let held: LastLook | null = null;
export const rememberLook = (look: LastLook | null): void => {
  held = look;
};
/** Only for the account that asked. */
export const lastLook = (account: string | undefined): LastLook | null =>
  held && held.account === account ? held : null;
