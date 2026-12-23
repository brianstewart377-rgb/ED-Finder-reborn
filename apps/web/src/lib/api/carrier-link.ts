// The carrier link ("Carrier link", step 3): what a member has agreed, the
// button that begins agreeing, and removing. Offered to the app through
// ./client, like everything in this folder.
import type { CarrierLink, CarrierLinkAnswer } from './generated/types.gen';
import {
  agreeToCarrierFuel as agreeToCarrierFuelCall,
  getCarrierLink as getCarrierLinkCall,
  removeCarrierLink as removeCarrierLinkCall,
  startCarrierLink as startCarrierLinkCall,
} from './generated/sdk.gen';

export type { CarrierLink, CarrierLinkAnswer };

export const getCarrierLink = async (
  signal?: AbortSignal,
): Promise<CarrierLinkAnswer> =>
  (await getCarrierLinkCall({ throwOnError: true, signal })).data;

/** Begins the Frontier sign-in whose key is kept, locked. Gives the address
 * to send the browser to. `wording` is the number of the text the page showed
 * the member; the site refuses one that has changed. */
export const startCarrierLink = async (
  returnTo: string,
  wording: number,
): Promise<string> =>
  (
    await startCarrierLinkCall({
      throwOnError: true,
      query: { return_to: returnTo },
      body: { wording },
    })
  ).data.authorization_url;

/** The member lets the fuel be read too, for a link from before the wording
 * named it. */
export const agreeToCarrierFuel = async (
  journalFid: string,
  wording: number,
): Promise<void> => {
  await agreeToCarrierFuelCall({
    throwOnError: true,
    path: { journal_fid: journalFid },
    body: { wording },
  });
};

/** Deletes the key kept for one commander, at once. */
export const removeCarrierLink = async (journalFid: string): Promise<void> => {
  await removeCarrierLinkCall({
    throwOnError: true,
    path: { journal_fid: journalFid },
  });
};
