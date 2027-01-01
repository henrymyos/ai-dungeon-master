// First page load: the campaign list and the usage panel are independent, so
// fetch them together. Usage only feeds a side-panel number; if it fails the
// list must still come back so the page can pick a campaign and stop loading.
// A list that fails is asked for again: without it a returning player gets the newcomer's
// form, as if the adventures were gone. Undefined when it never comes.
export async function firstLoad<T>(
  list: () => Promise<T | undefined>,
  usage: () => Promise<unknown>,
  waits = [1000, 3000],
): Promise<T | undefined> {
  const listed = async () => {
    let result = await list().catch(() => undefined);
    for (const ms of waits) {
      if (result) break;
      await new Promise((go) => setTimeout(go, ms));
      result = await list().catch(() => undefined);
    }
    return result;
  };
  const [result] = await Promise.all([listed(), usage().catch(() => undefined)]);
  return result;
}
