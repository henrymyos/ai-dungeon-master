// The action being typed, kept per adventure in this tab: it survives a reload (phones
// drop background tabs) and never follows the player into another adventure.
const key = (campaignId: string) => `aidm:draft:${campaignId}`;

export function readDraft(campaignId: string | null): string {
  try {
    return (campaignId && sessionStorage.getItem(key(campaignId))) || "";
  } catch {
    return "";
  }
}

export function saveDraft(campaignId: string, text: string) {
  try {
    if (text) sessionStorage.setItem(key(campaignId), text);
    else sessionStorage.removeItem(key(campaignId));
  } catch {
    // Storage blocked: the draft lasts until the page closes.
  }
}
