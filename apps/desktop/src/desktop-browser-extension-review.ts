import { dialog, type BrowserWindow } from "electron";
import { lstat, readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

const entry = z.string().min(1).max(512).refine(value => !/[\p{Cc}\p{Cf}]|__MSG_/iu.test(value));
const entries = z.array(entry).default([]);
const schema = z.object({
  name: z.string().min(1).max(256),
  version: entry,
  manifest_version: z.union([z.literal(2), z.literal(3)]),
  permissions: entries,
  host_permissions: entries,
  optional_permissions: entries,
  optional_host_permissions: entries,
  content_scripts: z.array(z.object({ matches: z.array(entry) })).default([]),
  default_locale: z.string().regex(/^[A-Za-z0-9_-]+$/).optional(),
});
const descriptions = new Map(Object.entries({
  activeTab: "Access the current tab when invoked",
  tabs: "Read tab titles and URLs",
  scripting: "Run scripts on permitted pages",
  cookies: "Read and change cookies on permitted sites",
  storage: "Save extension data",
  unlimitedStorage: "Store data without the normal quota",
  webRequest: "Observe network requests",
  webRequestBlocking: "Block or modify network requests",
  declarativeNetRequest: "Filter and redirect network requests",
  history: "Read and change browsing history",
  downloads: "Manage downloads",
  clipboardRead: "Read your clipboard",
  clipboardWrite: "Write to your clipboard",
  notifications: "Display notifications",
  debugger: "Inspect and control browser tabs",
  nativeMessaging: "Communicate with native programs",
  management: "Manage other extensions",
  proxy: "Change proxy settings",
}));

async function readJsonFile(file: string) {
  const info = await lstat(file);
  if (!info.isFile() || info.size > 1024 * 1024) throw new Error("Invalid extension metadata file.");
  return (await readFile(file, "utf8")).replace(/^\uFEFF/, "");
}

export async function readExtensionReview(directory: string) {
  const source = await readJsonFile(path.join(directory, "manifest.json"));
  const parsed = schema.safeParse(JSON.parse(source));
  if (!parsed.success) throw new Error("Cannot review this extension’s manifest or permissions.");
  const manifest = parsed.data;
  let name = manifest.name;
  const message = /^__MSG_(\w+)__$/i.exec(name)?.[1];
  if (message && manifest.default_locale) {
    const messages = JSON.parse(await readJsonFile(path.join(directory, "_locales", manifest.default_locale, "messages.json")));
    const key = Object.keys(messages).find(key => key.toLowerCase() === message.toLowerCase());
    if (key && typeof messages[key]?.message === "string") name = messages[key].message;
  }
  name = name.replace(/[\p{Cc}\p{Cf}]/gu, " ").slice(0, 100);
  const isHost = (value: string) => value === "<all_urls>" || value.includes("://");
  const sites = [...manifest.host_permissions, ...manifest.permissions.filter(isHost)];
  const scripts = manifest.content_scripts.flatMap(script => script.matches);
  const optional = [...manifest.optional_host_permissions, ...manifest.optional_permissions.filter(isHost)];
  const describe = (value: string) => descriptions.has(value) ? descriptions.get(value) + " (" + value + ")" : value;
  const lines: string[] = [];
  function group(label: string, values: string[]) {
    if (values.length) lines.push(label, ...Array.from(new Set(values), value => "• " + value));
  }
  group("Site access", sites);
  group("Can read and change page content", scripts);
  group("Requested permissions", manifest.permissions.filter(value => !isHost(value)).map(describe));
  group("Optional sites", optional);
  group("Optional permissions", manifest.optional_permissions.filter(value => !isHost(value)).map(describe));
  if (!lines.length) lines.push("No site access or API permissions declared.");
  const broad = [...sites, ...scripts].some(site => site === "<all_urls>" || /:\/\/\*(?:\/|$)/.test(site));
  return { source, name, version: manifest.version, lines, broad };
}

export type ExtensionReview = Omit<Awaited<ReturnType<typeof readExtensionReview>>, "source">;

export async function showExtensionReview(
  window: BrowserWindow, review: ExtensionReview, origin: string, loading: boolean,
) {
  const pages: string[][] = [[]];
  for (const line of review.lines) {
    const current = pages[pages.length - 1];
    if (current.length >= 10 || current.join("\n").length + line.length > 700) pages.push([line]);
    else current.push(line);
  }
  let page = 0;
  while (!window.isDestroyed()) {
    const last = page === pages.length - 1;
    const { response } = await dialog.showMessageBox(window, {
      type: review.broad ? "warning" : "info",
      title: "Extension permissions",
      message: review.name + "  " + review.version,
      detail: [
        origin,
        review.broad ? "Requests access across all sites or an entire web protocol." : "",
        "Applies across all chats, including signed-in pages. Some Chrome APIs may be unavailable.",
        pages.length > 1 ? "Permissions " + (page + 1) + " of " + pages.length : "",
        pages[page].join("\n"),
      ].filter(Boolean).join("\n\n"),
      buttons: [loading ? "Cancel" : "Close", ...(!last ? ["Next"] : loading ? ["Load for this session"] : []),
        ...(page > 0 ? ["Back"] : [])],
      defaultId: 0, cancelId: 0, noLink: true,
    });
    if (response === 0) return false;
    if (response === 1 && last && loading) return true;
    page += response === 1 && !last ? 1 : -1;
  }
  return false;
}
