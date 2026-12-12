import type { ReactNode } from "react";
import { useErrorToast } from "../../app/AppToastContext";
import { isConnectionErrorMessage } from "../../lib/error-messages";

/** The shell owns reconnecting after a transport outage. */
export function ErrorToast({ error, prefix, children }: {
  error: unknown;
  prefix?: string;
  children?: ReactNode;
}) {
  useErrorToast(error, { prefix });
  const message = error instanceof Error ? error.message : String(error ?? "");
  return error && !isConnectionErrorMessage(message) ? children ?? null : null;
}
