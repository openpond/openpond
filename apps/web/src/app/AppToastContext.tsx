import {
  createContext,
  useCallback,
  useContext,
  useState,
  useEffect,
  useRef,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import type { ShowAppToast } from "./app-state";
import { errorMessageForToast, isConnectionErrorMessage } from "../lib/error-messages";

const AppToastContext = createContext<ShowAppToast | null>(null);

// A modal makes the workspace inert. Mount the existing notifications inside
// the active form so validation errors remain visible and keyboard accessible.
export const RegisterToastTarget = createContext<((node: HTMLDivElement | null) => void | (() => void)) | undefined>(undefined);
const ToastTarget = createContext<HTMLElement | null>(null);

export function AppToastHost({ children }: { children: ReactNode }) {
  const target = useContext(ToastTarget);
  return target ? createPortal(children, target) : <div className="app-toast-anchor">{children}</div>;
}

export function AppToastProvider({
  children,
  showToast,
}: {
  children: ReactNode;
  showToast: ShowAppToast;
}) {
  const [targets, setTargets] = useState<HTMLElement[]>([]);
  const register = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    setTargets(current => [...current, node]);
    return () => setTargets(current => current.filter(target => target !== node));
  }, []);
  return (
    <AppToastContext.Provider value={showToast}>
      <RegisterToastTarget.Provider value={register}>
        <ToastTarget.Provider value={targets.at(-1) ?? null}>{children}</ToastTarget.Provider>
      </RegisterToastTarget.Provider>
    </AppToastContext.Provider>
  );
}

export function useAppToast(): ShowAppToast | null {
  return useContext(AppToastContext);
}

export function useErrorToast(
  error: unknown,
  options: {
    enabled?: boolean;
    fallback?: string;
    prefix?: string;
  } = {},
): void {
  const showToast = useAppToast();
  const lastMessageRef = useRef<string | null>(null);
  const enabled = options.enabled ?? true;
  const fallback = options.fallback ?? "Something went wrong.";
  const prefix = options.prefix?.trim() ?? "";
  const rawMessage = error instanceof Error ? error.message : String(error ?? "");
  const message = error == null || error === "" || isConnectionErrorMessage(rawMessage)
    ? null
    : `${prefix}${prefix ? ": " : ""}${errorMessageForToast(error, fallback)}`;

  useEffect(() => {
    if (!enabled || !message) {
      lastMessageRef.current = null;
      return;
    }
    if (lastMessageRef.current === message) return;
    lastMessageRef.current = message;
    showToast?.(message, "error", { dedupeKey: `error:${message}` });
  }, [enabled, message, showToast]);
}
