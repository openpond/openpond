// The hosted feature can be enabled without restarting the desktop. Only
// suppress automatic probes for this explicit response, never transport errors.
export const PAL_DISABLED_RECHECK_MS = 5 * 60_000;

export function isPalDisabled(error: unknown): error is Error {
  return error instanceof Error && error.message === "ponder_pal_disabled";
}
