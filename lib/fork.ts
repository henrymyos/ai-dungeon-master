/**
 * Maps the source campaign's summary cursor (a dm_messages id) onto the
 * fork's copied rows. `sourceIds` and `newIds` are the copied messages'
 * ids in the same (insert) order. Null means the fork starts without the
 * recap: either there was none, or it covers turns past the fork point.
 */
export function forkSummaryCursor(
  cursor: number | null,
  sourceIds: number[],
  newIds: number[],
): number | null {
  if (cursor == null) return null;
  const i = sourceIds.indexOf(cursor);
  return i === -1 ? null : (newIds[i] ?? null);
}
