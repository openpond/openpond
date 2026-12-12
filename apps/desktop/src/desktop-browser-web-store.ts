import { restrictExtensionSites } from "./desktop-browser-extension-sites.js";
import { BinaryReader, WireType } from "@bufbuild/protobuf/wire";
import { createHash, createVerify } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { unzip, type Unzipped } from "fflate";

// Chromium's production Web Store publisher SPKI SHA-256, not the test key.
// https://chromium.googlesource.com/chromium/src/+/main/components/crx_file/crx_verifier.cc
const STORE_KEY = "61f7f2a6bfcf74cd0bc1fe2497cc9b04254c658f79f2145392867ea8366367cf";
const MAX_PACKAGE = 32 * 1024 * 1024;
const MAX_EXPANDED = 96 * 1024 * 1024;

export function storeExtensionId(url: string) {
  const listing = new URL(url);
  if (listing.origin !== "https://chromewebstore.google.com" || listing.username || listing.password) return;
  return /^\/detail\/(?:[^/]+\/)?([a-p]{32})\/?$/.exec(listing.pathname)?.[1];
}

async function download(id: string) {
  const url = new URL("https://clients2.google.com/service/update2/crx");
  url.search = new URLSearchParams({
    response: "redirect", prodversion: process.versions.chrome, acceptformat: "crx3",
    x: "id=" + id + "&installsource=ondemand&uc",
  }).toString();
  const signal = AbortSignal.timeout(45_000);
  let target = url;
  for (let attempt = 0; attempt < 4; attempt++) {
    const response = await fetch(target, { redirect: "manual", credentials: "omit", signal });
    const next = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && next) {
      await response.body?.cancel();
      target = new URL(next, target);
      if (!["https://clients2.google.com", "https://clients2.googleusercontent.com", "https://dl.google.com"].includes(target.origin)) break;
      continue;
    }
    if (response.status !== 200 || !response.body) break;
    const chunks: Uint8Array[] = [];
    let total = 0;
    const reader = response.body.getReader();
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_PACKAGE) {
        await reader.cancel();
        throw new Error("Extension download exceeds 32 MB.");
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks);
  }
  throw new Error("The Chrome Web Store did not provide a compatible extension.");
}

// CRX3 is a protobuf envelope. Verify the exact signed bytes before touching
// the archive, including both the requested developer identity and Google.
function fields(bytes: Uint8Array) {
  const reader = new BinaryReader(bytes);
  const fields = new Map<number, Uint8Array[]>();
  while (reader.pos < reader.len) {
    const [tag, wire] = reader.tag();
    if (wire !== WireType.LengthDelimited) throw new Error("Invalid extension header.");
    const entries = fields.get(tag) ?? [];
    if (entries.length >= 16) throw new Error("Too many extension proofs.");
    entries.push(reader.bytes());
    fields.set(tag, entries);
  }
  return fields;
}

function required(fields: Map<number, Uint8Array[]>, tag: number) {
  const values = fields.get(tag);
  if (values?.length !== 1) throw new Error("Missing or ambiguous extension signature.");
  return Buffer.from(values[0]);
}

export function verifyStorePackage(file: Buffer, id: string) {
  if (!/^[a-p]{32}$/.test(id) || file.length < 12 || file.toString("latin1", 0, 4) !== "Cr24" || file.readUInt32LE(4) !== 3) {
    throw new Error("Expected a signed Chrome extension.");
  }
  const end = 12 + file.readUInt32LE(8);
  if (end > 512 * 1024 || end >= file.length) throw new Error("Invalid extension header length.");
  const header = fields(file.subarray(12, end));
  const signed = required(header, 10000);
  const signedId = required(fields(signed), 1).toString("hex");
  const requested = Array.from(id, character => (character.charCodeAt(0) - 97).toString(16)).join("");
  if (signedId !== requested) throw new Error("The package does not match this Store listing.");
  const archive = file.subarray(end);
  const length = Buffer.alloc(4);
  length.writeUInt32LE(signed.length);
  let developerKey: string | undefined;
  let publisher = false;
  for (const proof of [...(header.get(2) ?? []), ...(header.get(3) ?? [])]) {
    const data = fields(proof);
    const key = required(data, 1);
    const digest = createHash("sha256").update(key).digest("hex");
    if (digest !== STORE_KEY && !digest.startsWith(requested)) continue;
    const verifier = createVerify("SHA256");
    verifier.update("CRX3 SignedData\0").update(length).update(signed).update(archive);
    if (!verifier.verify({ key, format: "der", type: "spki" }, required(data, 2))) {
      throw new Error("Invalid Chrome Web Store signature.");
    }
    if (digest === STORE_KEY) publisher = true;
    else developerKey = key.toString("base64");
  }
  if (!publisher || !developerKey) throw new Error("Could not verify both Chrome Web Store signatures.");
  return { archive, developerKey };
}

export async function unpackStoreExtension(id: string, directory: string, sites?: string[]) {
  const { archive, developerKey } = verifyStorePackage(await download(id), id);
  let total = 0;
  const seen = new Set<string>();
  const files = await new Promise<Unzipped>((resolve, reject) => {
    unzip(archive, { filter(entry) {
      const name = entry.name;
      if (name.endsWith("/") || name.startsWith("_metadata/")) return false;
      total += entry.originalSize;
      const segments = name.split("/");
      if (seen.size >= 5000 || total > MAX_EXPANDED || name.length > 512 || /[\\:\0]/.test(name) ||
          segments.some(part => !part || part === "." || part === ".." || part === "__proto__" || part.startsWith(".env")) ||
          seen.has(name)) throw new Error("Invalid or oversized extension archive.");
      seen.add(name);
      return true;
    } }, (error, contents) => error ? reject(error) : resolve(contents));
  });
  if (!files["manifest.json"] || files["manifest.json"].length > 1024 * 1024) throw new Error("Invalid Store manifest.");
  const original = JSON.parse(new TextDecoder().decode(files["manifest.json"]));
  const manifest = sites ? restrictExtensionSites(original, sites) : original;
  // Preserve the verified ID when Electron loads this as an unpacked extension.
  manifest.key = developerKey;
  files["manifest.json"] = Buffer.from(JSON.stringify(manifest));
  for (const [name, bytes] of Object.entries(files)) {
    const file = path.join(directory, name);
    await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    await writeFile(file, bytes, { flag: "wx", mode: 0o600 });
  }
}
