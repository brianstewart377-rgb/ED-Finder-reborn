/** "Sol", "Sol and Achenar", "Sol, Achenar and Maia"; of more than `most` the
 * first few, and how many more: "Sol, Achenar and 4 more". With "or" for `last`:
 * "Sol, Achenar or Maia". */
export function inARow(
  names: readonly string[],
  most = Infinity,
  last: 'and' | 'or' = 'and',
): string {
  const said =
    names.length > most
      ? [...names.slice(0, most - 1), `${names.length - most + 1} more`]
      : names;
  return said.length < 2
    ? said.join('')
    : `${said.slice(0, -1).join(', ')} ${last} ${said.at(-1)}`;
}
