// The carrier link ("Carrier link", step 3): what a member has agreed, the
// button that begins agreeing, and removing. Offered to the app through
// ./client, like everything in this folder.
import type { CarrierLink, CarrierLinkAnswer } from './generated/types.gen';
import {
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
 * to send the browser to. `consentVersion` is the wording the member read, as
 * `getCarrierLink` gave it; the site refuses a wording that has changed. */
export const startCarrierLink = async (
  returnTo: string,
  consentVersion: number,
): Promise<string> =>
  (
    await startCarrierLinkCall({
      throwOnError: true,
      query: { return_to: returnTo },
      body: { consent_version: consentVersion },
    })
  ).data.authorization_url;

/** Deletes the key kept for one commander, at once. */
export const removeCarrierLink = async (journalFid: string): Promise<void> => {
  await removeCarrierLinkCall({
    throwOnError: true,
    path: { journal_fid: journalFid },
  });
};
