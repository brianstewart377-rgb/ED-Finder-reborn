// What the game calls a government and a security level since its update of
// 9 December 2026. Spansh, where ours come from, still writes the old
// "Anarchy". Any other word is shown as it comes, so a new one is not lost.

const OLD = 'Anarchy';

/** "Criminal" for what was Anarchy; every other word as it is. */
export const governmentInGame = <T extends string | null | undefined>(
  word: T,
): T | 'Criminal' => (word === OLD ? 'Criminal' : word);

/** The levels "Low Criminal" to "High Criminal" come as the game has them. The
 * old word says two things: nobody polices an empty system; and one that people
 * live in has not been visited since the update, so its level is not known. */
export const securityInGame = (word: string, isInhabited: boolean): string =>
  word !== OLD
    ? word
    : isInhabited
      ? 'Criminal, level not known yet'
      : 'Un-policed';

/** The same said of a system, in a sentence: "High security", "Low Criminal
 * security". What the old word stands for says it all by itself. */
export const securityWords = (word: string, isInhabited: boolean): string => {
  const said = securityInGame(word, isInhabited);
  return said === word ? `${said} security` : said;
};
