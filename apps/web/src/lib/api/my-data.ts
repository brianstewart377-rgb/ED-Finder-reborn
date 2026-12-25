// Everything the site keeps that is the member's own, as one file. Offered to
// the app through ./client, like everything in this folder.
import { downloadMyData as downloadMyDataCall } from './generated/sdk.gen';

/** The last word of a whole file (apps/api/src/edfinder_api/my_data.py). */
const WHOLE = /"complete": true\}\s*$/u;

/** The connection ended before the file did. */
export class CutOff extends Error {}

/** The file. `heard` is told how many bytes have come so far. A file that was
 * cut off on the way is an error, never a file. */
export async function downloadMyData(
  heard: (bytes: number) => void,
  signal?: AbortSignal,
): Promise<Blob> {
  const { data } = await downloadMyDataCall({
    throwOnError: true,
    parseAs: 'stream',
    signal,
  });
  const reader = (data as unknown as ReadableStream<Uint8Array>).getReader();
  const pieces: BlobPart[] = [];
  let bytes = 0;
  let end = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    pieces.push(value as Uint8Array<ArrayBuffer>);
    bytes += value.length;
    end = (end + new TextDecoder().decode(value.slice(-40))).slice(-40);
    heard(bytes);
  }
  if (!WHOLE.test(end)) throw new CutOff('the file was cut off');
  return new Blob(pieces, { type: 'application/json' });
}
