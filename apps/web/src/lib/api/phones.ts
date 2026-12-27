// The phones a member has messages on. Offered to the app through ./client,
// like everything in this folder.
import type {
  MemberPhone,
  MemberPhones,
  NewPhone,
  PhoneTest,
  PhoneWanted,
} from './generated/types.gen';
import {
  addMemberPhone as addCall,
  changeMemberPhone as changeCall,
  getMemberPhones as getCall,
  leaveMemberPhone as leaveCall,
  openedOnMemberPhone as openedCall,
  removeMemberPhone as removeCall,
  testMemberPhone as testCall,
} from './generated/sdk.gen';

export type { MemberPhone, MemberPhones, NewPhone, PhoneTest, PhoneWanted };

export const getMemberPhones = async (
  signal?: AbortSignal,
): Promise<MemberPhones> =>
  (await getCall({ throwOnError: true, signal })).data;

/** Messages on this phone, from now on. */
export const addMemberPhone = async (phone: NewPhone): Promise<MemberPhone> =>
  (await addCall({ throwOnError: true, body: phone })).data;

export const changeMemberPhone = async (
  phoneId: string,
  wanted: PhoneWanted,
): Promise<MemberPhone> =>
  (
    await changeCall({
      throwOnError: true,
      path: { phone_id: phoneId },
      body: wanted,
    })
  ).data;

export const removeMemberPhone = async (phoneId: string): Promise<void> => {
  await removeCall({ throwOnError: true, path: { phone_id: phoneId } });
};

/** No more messages on this phone: for the phone itself, as it signs out. */
export const leaveMemberPhone = async (
  address: string,
  signal?: AbortSignal,
): Promise<void> => {
  await leaveCall({
    throwOnError: true,
    body: { push_address: address },
    signal,
  });
};

/** The site is open on this phone, by the sign-in it has now. */
export const openedOnMemberPhone = async (address: string): Promise<void> => {
  await openedCall({ throwOnError: true, body: { push_address: address } });
};

/** One message at once, and what became of it. */
export const testMemberPhone = async (phoneId: string): Promise<PhoneTest> =>
  (await testCall({ throwOnError: true, path: { phone_id: phoneId } })).data;
