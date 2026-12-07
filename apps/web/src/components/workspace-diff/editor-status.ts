import { createContext } from "react";

// Cursor updates render into this slot without rerendering the workspace shell.
export const EditorStatusSlot = createContext<HTMLElement | null>(null);
