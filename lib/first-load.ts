// First page load: the campaign list and the usage panel are independent, so
// fetch them together. Usage only feeds a side-panel number; if it fails the
// list must still come back so the page can pick a campaign and stop loading.
export async function firstLoad<T>(
  list: () => Promise<T>,
  usage: () => Promise<unknown>,
): Promise<T> {
  const [result] = await Promise.all([list(), usage().catch(() => undefined)]);
  return result;
}
