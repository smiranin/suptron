/**
 * The Share of a Slot, a Side Slot or the Core: its part of the Mission's work in percent.
 * `bare` leaves the word "Share" out, for a table column that is headed by it. Nothing when the
 * Mission has no Shares.
 */
export function ShareLabel({
  share,
  bare = false,
  className,
}: {
  share: number | undefined;
  bare?: boolean;
  className?: string;
}) {
  if (share === undefined) return null;
  return (
    <span className={className} data-testid="share-label">
      {bare ? '' : 'Share '}
      {share.toFixed(1)}%
    </span>
  );
}
