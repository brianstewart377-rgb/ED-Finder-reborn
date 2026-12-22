// A person's own journals: their commanders, what was imported, and what
// they have offered to the shared galaxy.
// Offered to the app through ./client, like everything in this folder.
import {
  ADMIN_TOKEN_SESSION_KEY,
  ApiError,
  LEGACY_ADMIN_ENDPOINTS,
  adminEndpointClass,
  apiRequest,
  canonicalApiPath,
} from '@ed-finder/api-client/core';
import type {
  JournalTripDays,
  JournalTripNew,
  V3JournalImportRequest,
} from './generated';
import {
  addJournalTrip,
  changeJournalTrip,
  createVerifiedJournalImport,
  getJournalFilesToSendAgain,
  getJournalFlightDay,
  getJournalFlightDays,
  getJournalGalaxyImpact,
  getJournalSystemFirsts,
  getJournalSystemsHistory,
  getJournalTrip,
  getJournalTrips,
  getV3JournalSummary,
  listJournalGalaxyContributions,
  listVerifiedCommanders,
  offerJournalGalaxyFacts,
  removeJournalTrip,
  withdrawJournalGalaxyContribution,
} from './generated/sdk.gen';

export const getVerifiedCommanders = async (signal?: AbortSignal) =>
  (await listVerifiedCommanders({ throwOnError: true, signal })).data;

/** Account-wide import metadata distinguishes no journals from an empty viewport. */
export const getCommanderJournalSummary = async (signal?: AbortSignal) =>
  (await getV3JournalSummary({ throwOnError: true, signal })).data;

export const getGalaxyImpact = async (signal?: AbortSignal) =>
  (await getJournalGalaxyImpact({ throwOnError: true, signal })).data;

export const importVerifiedJournals = async (
  body: V3JournalImportRequest,
  signal?: AbortSignal,
) =>
  (await createVerifiedJournalImport({ body, throwOnError: true, signal }))
    .data;

/** How many of the account's files would add something if sent once more. */
export const getFilesToSendAgain = async (signal?: AbortSignal) =>
  (await getJournalFilesToSendAgain({ throwOnError: true, signal })).data.files;

/** The most systems asked about at once: the API's own limit. */
export const SYSTEMS_ASKED_AT_ONCE = 500;

/** What the account's own journals say of many systems. */
export const getSystemsHistory = async (
  systems: readonly string[],
  signal?: AbortSignal,
) =>
  (
    await getJournalSystemsHistory({
      body: { systems: [...systems] },
      throwOnError: true,
      signal,
    })
  ).data;

/** What the account's own journals say of one system: the visits, what was
 *  done at each body, and who was there first. */
export const getSystemFirsts = async (id64: string, signal?: AbortSignal) =>
  (
    await getJournalSystemFirsts({
      path: { system_id64: id64 },
      throwOnError: true,
      signal,
    })
  ).data;

/** The days one of the account's commanders has something on, newest first.
 *  With no commander, the one with the newest day. */
export const getFlightDays = async (
  timeZone: string,
  commanderId: string | null,
  signal?: AbortSignal,
) =>
  (
    await getJournalFlightDays({
      query: { time_zone: timeZone, commander_id: commanderId },
      throwOnError: true,
      signal,
    })
  ).data;

/** Where a commander went on one day ("2026-12-20"), and what they did. */
export const getFlightDay = async (
  day: string,
  commanderId: string,
  timeZone: string,
  signal?: AbortSignal,
) =>
  (
    await getJournalFlightDay({
      path: { day },
      query: { commander_id: commanderId, time_zone: timeZone },
      throwOnError: true,
      signal,
    })
  ).data;

/** The trips a member has named for one of their commanders, the newest
 *  first. */
export const getTrips = async (commanderId: string, signal?: AbortSignal) =>
  (
    await getJournalTrips({
      query: { commander_id: commanderId },
      throwOnError: true,
      signal,
    })
  ).data;

/** One trip: its route for the map, and its sums, worked out now. */
export const getTrip = async (
  id: string,
  timeZone: string,
  signal?: AbortSignal,
) =>
  (
    await getJournalTrip({
      path: { trip_id: id },
      query: { time_zone: timeZone },
      throwOnError: true,
      signal,
    })
  ).data;

export const addTrip = async (body: JournalTripNew) =>
  (await addJournalTrip({ body, throwOnError: true })).data;

export const changeTrip = async (id: string, body: JournalTripDays) =>
  (
    await changeJournalTrip({
      path: { trip_id: id },
      body,
      throwOnError: true,
    })
  ).data;

/** Forgets the trip's name and days. The journals stay. */
export const removeTrip = async (id: string): Promise<void> => {
  await removeJournalTrip({ path: { trip_id: id }, throwOnError: true });
};

export const offerGalaxyFacts = async (
  importId: string,
  fileSha256: string[],
  signal?: AbortSignal,
) =>
  (
    await offerJournalGalaxyFacts({
      path: { import_id: importId },
      body: {
        policy_version: 'journal-galaxy-physical-v1',
        share_on_site_and_api: true,
        file_sha256: fileSha256,
      },
      throwOnError: true,
      signal,
    })
  ).data;

export const getGalaxyContributions = async (
  offset = 0,
  signal?: AbortSignal,
) =>
  (
    await listJournalGalaxyContributions({
      query: { offset, limit: 50 },
      throwOnError: true,
      signal,
    })
  ).data;

export const withdrawGalaxyContribution = async (
  id: string,
  signal?: AbortSignal,
) =>
  (
    await withdrawJournalGalaxyContribution({
      path: { contribution_id: id },
      throwOnError: true,
      signal,
    })
  ).data;

export {
  ADMIN_TOKEN_SESSION_KEY,
  ApiError,
  LEGACY_ADMIN_ENDPOINTS,
  adminEndpointClass,
  apiRequest,
  canonicalApiPath,
};
