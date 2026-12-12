import { z } from "zod";

// Electron loads unpacked extensions without Chrome's site access UI. Narrow
// the verified package's temporary manifest before any extension code runs.
const strings = z.array(z.string());
const siteManifest = z.looseObject({
  permissions: strings.optional(),
  optional_permissions: strings.optional(),
  host_permissions: strings.optional(),
  optional_host_permissions: strings.optional(),
  content_scripts: z.array(z.looseObject({ matches: strings })).optional(),
});

export function parseExtensionSites(input: unknown): string[] {
  if (typeof input !== "string" || input.length > 2048) throw new Error("Enter a list of website hostnames.");
  const sites = new Set<string>();
  for (const raw of input.split(",")) {
    const host = raw.trim().toLowerCase();
    if (!host || host.length > 253 || !host.split(".").every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
        || !URL.canParse("https://" + host) || new URL("https://" + host).hostname !== host) {
      throw new Error("Enter exact hostnames such as github.com, without wildcards, paths or ports.");
    }
    sites.add(host);
  }
  if (sites.size > 20) throw new Error("Choose up to 20 sites per extension.");
  return [...sites];
}

export function restrictExtensionSites(source: unknown, sites: string[]) {
  const parsed = siteManifest.safeParse(source);
  if (!parsed.success) throw new Error("This extension’s site permissions could not be restricted.");
  const manifest = parsed.data;
  const matched = new Set<string>();

  function intersect(pattern: string): string[] {
    const parts = /^(\*|https?):\/\/([^/]+)(\/.*)$/.exec(pattern === "<all_urls>" ? "*://*/*" : pattern);
    if (!parts) return [];
    const [, scheme, rawHost, path] = parts;
    const host = rawHost.toLowerCase();
    const wildcard = host.startsWith("*.");
    const base = wildcard ? host.slice(2) : host;
    return sites.filter(site => host === "*" || site === base || (wildcard && site.endsWith("." + base)))
      .map(site => {
        matched.add(site);
        return scheme + "://" + site + path;
      });
  }

  // Site grants cannot constrain global APIs like debugger, proxy or tabs.
  // Keep only capabilities suitable for site-scoped page extensions.
  const scoped = new Set(["storage", "unlimitedStorage", "alarms", "i18n", "scripting", "contextMenus", "idle"]);
  for (const key of ["permissions", "optional_permissions"] as const) {
    const values = manifest[key];
    if (values) manifest[key] = values.flatMap(value => scoped.has(value) ? [value] : intersect(value));
  }
  for (const key of ["host_permissions", "optional_host_permissions"] as const) {
    if (manifest[key]) manifest[key] = manifest[key].flatMap(intersect);
  }
  if (manifest.content_scripts) {
    manifest.content_scripts = manifest.content_scripts.flatMap(script => {
      const matches = script.matches.flatMap(intersect);
      if (!matches.length) return [];
      delete script.match_about_blank;
      delete script.match_origin_as_fallback;
      return [{ ...script, matches }];
    });
    if (!manifest.content_scripts.length) delete manifest.content_scripts;
  }
  delete manifest.declarative_net_request;
  delete manifest.devtools_page;
  const missing = sites.filter(site => !matched.has(site));
  if (missing.length) throw new Error("This extension does not request site access for " + missing.join(", ") + ".");
  return manifest;
}
