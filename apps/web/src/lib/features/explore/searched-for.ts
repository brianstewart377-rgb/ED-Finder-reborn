/**
 * A search in one line, as it stands above what it found on a phone: "Near
 * Sol, 250 ly, Refinery".
 */
export function searchedFor(asked: {
  /** The system searched near, and how far from it. */
  near: { name: string; radius: number } | null;
  /** With no system: how far from inhabited space. */
  reach?: number;
  what: string;
  /** How many body filters are on. */
  filters?: number;
  /** Only the systems that can be claimed now. */
  claimable?: boolean;
}): string {
  const whole = (figure: number) => figure.toLocaleString('en-GB');
  const { near, reach, what, filters = 0, claimable = false } = asked;
  return [
    ...(near ? [`Near ${near.name}`, `${whole(near.radius)} ly`] : []),
    ...(!near && reach !== undefined
      ? [`Up to ${whole(reach)} ly from inhabited space`]
      : []),
    what,
    ...(claimable ? ['only what I can claim now'] : []),
    ...(filters ? [`${filters} body filter${filters === 1 ? '' : 's'}`] : []),
  ].join(', ');
}
