export function hostedConversationUrl(
  webBaseUrl: string,
  conversationId: string | null
): string {
  const baseUrl = new URL(webBaseUrl);
  baseUrl.pathname = conversationId
    ? `/sandboxes/work/${encodeURIComponent(conversationId)}`
    : "/sandboxes/work";
  baseUrl.search = "";
  baseUrl.hash = "";
  return baseUrl.toString();
}

export async function openExternalUrl(
  url: string,
  conversationId: string | null
): Promise<void> {
  const browser = window.openpond?.browser;
  if (browser?.openExternal) {
    const result = await browser.openExternal({
      conversationId: conversationId ?? "hosted-scheduled-work",
      url,
    });
    if (result.ok) return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}
