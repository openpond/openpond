import { createContext } from "react";
import { ANTIGRAVITY_PROVIDER_ID } from "@openpond/contracts";
import type { VoiceModel, VoicePreferences } from "@openpond/persistence/schemas/client-state";
import { clientChoiceStorage } from "./client-choice-storage";

export const VoiceProviderContext = createContext<string | undefined>(undefined);
export const voicePreferencesKey = "openpond.voice.preferences";
export const voiceLabels: Record<VoiceModel, string> = {
  "small.en-q5_1": "Small English",
  "large-v3-turbo-q5_0": "Large V3 Turbo",
};

export function readVoicePreferences(): VoicePreferences {
  return JSON.parse(clientChoiceStorage.getItem(voicePreferencesKey) ?? "{}");
}

export function selectedVoiceModel(provider?: string): VoiceModel | undefined {
  const choices = readVoicePreferences();
  const key = provider === ANTIGRAVITY_PROVIDER_ID ? "antigravity" : provider;
  const override = key === "codex" || key === "claude-code" || key === "antigravity" ? choices[key] : undefined;
  return override ?? choices.default;
}
