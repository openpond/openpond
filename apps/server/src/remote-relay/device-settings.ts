import type { RemoteAccessSettingsAction, RemoteDevice } from "@openpond/contracts";
import { z } from "zod";
import { createSelectedRemoteClient } from "./client.js";
import { eligibleForRemote } from "./catalog.js";
import { unresolvedLocalOwnership } from "./ownership-settings.js";
import type { RemoteRelayDependencies, Selected } from "./manager-types.js";
import type { loadRemoteAccessPreference } from "./preference.js";

export async function remoteDeviceSettings(
  deps: RemoteRelayDependencies,
  current: Selected,
  preference: Awaited<ReturnType<typeof loadRemoteAccessPreference>>,
  action: RemoteAccessSettingsAction,
  payload: unknown,
  localDeviceId: string | undefined,
  disconnect: () => Promise<void>,
  assertCurrentAccount: () => void,
) {
  const client = createSelectedRemoteClient(deps.installation, current);
  let updated: RemoteDevice | undefined;
  if (action === "rename" || action === "remove" || action === "disable-device") {
    const input = z
      .object({
        deviceId: z.string().uuid(),
        revision: z.number().int().positive(),
        name: z.string().min(1).max(200).optional(),
      })
      .strict()
      .parse(payload);
    const source = preference.deviceId(current.owner);
    if (!source) throw new Error("remote_device_not_enrolled");
    const changed = (await client.signed("/v1/remote-devices/device-management", {
      deviceId: source,
      action: action === "disable-device" ? "disable" : action,
      targetDeviceId: input.deviceId,
      revision: input.revision,
      ...(input.name ? { name: input.name } : {}),
    })) as { device: RemoteDevice };
    assertCurrentAccount();
    if (input.deviceId === localDeviceId) updated = changed.device;
    if (["remove", "disable-device"].includes(action) && input.deviceId === localDeviceId) {
      await preference.set(current.owner, false);
      await disconnect();
    }
  }
  const source = preference.deviceId(current.owner);
  const devices = source
    ? ((await client.signed("/v1/remote-devices/device-management", {
        deviceId: source,
        action: "list",
      })) as { devices: RemoteDevice[] })
    : { devices: [] };
  updated = devices.devices.find((value) => value.id === source) ?? updated;
  const qualify = await deps.prepareOwnerAttachment(current.owner);
  const unresolvedTasks = await unresolvedLocalOwnership({
    sessions: await deps.store.sessionShells(),
    qualify,
    latestTurn: (id) => deps.store.latestTurnForSession(id),
    assertCurrent: assertCurrentAccount,
  });
  const choices = (await deps.store.sessionShells({ localOwnerOnly: true }))
    .filter((s) => eligibleForRemote(s, current.owner))
    .map(({ id, title }) => ({ id, title }));
  assertCurrentAccount();

  return { updated, devices: devices.devices, unresolvedTasks, choices };
}
