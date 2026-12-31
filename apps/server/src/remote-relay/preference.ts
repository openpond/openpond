import { createHash, randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, unlink } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

export const RemoteSelection = z
  .object({
    mode: z.enum(["all", "selected"]),
    sessionIds: z.array(z.string().min(1).max(512)).max(500),
    tracking: z.array(z.string().min(1).max(512)).max(500),
    revision: z.number().int().nonnegative(),
  })
  .strict();
const State = z
  .object({
    selections: z.record(z.string(), RemoteSelection).default({}),
    version: z.literal(1),
    disabled: z.array(z.string().regex(/^[a-f0-9]{64}$/)),
    devices: z.record(z.string(), z.string().uuid()).default({}),
  })
  .strict();
export type DeviceOwner = {
  installationId: string;
  profileId: string;
  ownerUserId: string;
  teamId: string | null;
  audience: string;
};
export function deviceOwnerKey(owner: DeviceOwner) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        owner.installationId,
        owner.profileId,
        owner.ownerUserId,
        owner.teamId,
        owner.audience,
      ]),
    )
    .digest("hex");
}

/** Remote access is one human choice for this installation/account/profile. */
function accountPreferenceKey(owner: DeviceOwner) {
  return createHash("sha256")
    .update(
      JSON.stringify([owner.installationId, owner.profileId, owner.ownerUserId, owner.audience]),
    )
    .digest("hex");
}

/** Off and remote unlink persist independently of credentials and connection health. */
export async function loadRemoteAccessPreference(storeDir: string) {
  const directory = path.join(storeDir, "remote-relay");
  const file = path.join(directory, "preference.json");
  await mkdir(directory, { recursive: true, mode: 0o700 });
  let disabled = new Set<string>();
  let devices: Record<string, string> = {};
  let selections: Record<string, z.infer<typeof RemoteSelection>> = {};
  try {
    const stored = State.parse(JSON.parse(await readFile(file, "utf8")));
    disabled = new Set(stored.disabled);
    devices = stored.devices;
    selections = stored.selections;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  let queue: Promise<unknown> = Promise.resolve();
  return {
    selection(owner: DeviceOwner): z.infer<typeof RemoteSelection> {
      const key = deviceOwnerKey(owner);
      return (
        selections[key] ?? {
          mode: devices[key] ? "all" : "selected",
          sessionIds: [],
          tracking: [],
          revision: 0,
        }
      );
    },
    enabled(owner: DeviceOwner) {
      return !disabled.has(accountPreferenceKey(owner)) && !disabled.has(deviceOwnerKey(owner));
    },
    async capture(owner: DeviceOwner) {
      // Preserve a previously saved Off for the active scope before it changes.
      // No task or inactive account is inferred or reassigned during this upgrade.
      if (disabled.has(deviceOwnerKey(owner))) await this.set(owner, false);
    },
    deviceId(owner: DeviceOwner) {
      return devices[deviceOwnerKey(owner)] ?? null;
    },
    setDeviceId(owner: DeviceOwner, deviceId: string) {
      return this.set(owner, undefined, deviceId);
    },
    set(
      owner: DeviceOwner,
      enabled: boolean | undefined,
      deviceId?: string,
      selection?: z.infer<typeof RemoteSelection>,
    ) {
      const operation = queue.then(async () => {
        const next = new Set(disabled);
        const key = accountPreferenceKey(owner);
        const scopeKey = deviceOwnerKey(owner);
        next.delete(scopeKey);
        if (enabled ?? this.enabled(owner)) next.delete(key);
        else next.add(key);
        const previous = this.selection(owner);
        if (selection && selection.revision !== previous.revision)
          throw new Error("remote_selection_changed");
        const nextSelections = {
          ...selections,
          [scopeKey]: selection ? { ...selection, revision: previous.revision + 1 } : previous,
        };
        const nextDevices = { ...devices, ...(deviceId ? { [scopeKey]: deviceId } : {}) };
        const temporary = path.join(directory, `${randomUUID()}.tmp`);
        try {
          const handle = await open(temporary, "wx", 0o600);
          try {
            await handle.writeFile(
              JSON.stringify({
                version: 1,
                disabled: [...next],
                devices: nextDevices,
                selections: nextSelections,
              }),
            );
            await handle.sync();
          } finally {
            await handle.close();
          }
          await rename(temporary, file);
          if (process.platform !== "win32") {
            const directoryHandle = await open(directory, "r");
            try {
              await directoryHandle.sync();
            } finally {
              await directoryHandle.close();
            }
          }
          disabled = next;
          devices = nextDevices;
          selections = nextSelections;
        } finally {
          await unlink(temporary).catch((error) => {
            if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
          });
        }
      });
      queue = operation.catch(() => undefined);
      return operation;
    },
  };
}
