// Who gets in: an invited player's sign-in, and the owner's page of invites
// and members.
// Offered to the app through ./client, like everything in this folder.
import type {
  Invite,
  Member,
  MembersAnswer,
  NewInvite,
} from './generated/types.gen';
import {
  cancelInvite as cancelInviteCall,
  frontierLinkApiV1AuthFrontierLinkPost,
  letMemberBackIn as letMemberBackInCall,
  listMembers,
  makeInvite as makeInviteCall,
  startInvitedSignIn as startInvitedSignInCall,
  stopMember as stopMemberCall,
} from './generated/sdk.gen';

export type { Invite, Member, MembersAnswer, NewInvite };

/** Begins the sign-in of somebody with an invite link. Gives the address at
 *  Frontier to go to. The secret goes in the body, never in an address. */
export const startInvitedSignIn = async (secret: string): Promise<string> =>
  (await startInvitedSignInCall({ throwOnError: true, body: { secret } })).data
    .authorization_url;

/** Links a commander whose own ED-Finder account is empty: that account is
 *  closed, and the commander comes to this one. Only when the member asked. */
export const startBringingCommander = async (
  returnTo: string,
): Promise<string> =>
  (
    await frontierLinkApiV1AuthFrontierLinkPost({
      throwOnError: true,
      query: { return_to: returnTo, bring_account: true },
    })
  ).data.authorization_url;

export const getMembers = async (
  signal?: AbortSignal,
): Promise<MembersAnswer> =>
  (await listMembers({ throwOnError: true, signal })).data;

/** The link is in this answer and nowhere else, ever. */
export const makeInvite = async (note: string): Promise<NewInvite> =>
  (
    await makeInviteCall({
      throwOnError: true,
      body: { note: note.trim() || null },
    })
  ).data;

export const cancelInvite = async (id: string): Promise<void> => {
  await cancelInviteCall({ throwOnError: true, path: { invite_id: id } });
};

export const stopMember = async (accountId: string): Promise<void> => {
  await stopMemberCall({ throwOnError: true, path: { account_id: accountId } });
};

export const letMemberBackIn = async (accountId: string): Promise<void> => {
  await letMemberBackInCall({
    throwOnError: true,
    path: { account_id: accountId },
  });
};
