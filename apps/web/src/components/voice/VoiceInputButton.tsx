import { clientChoiceStorage, useHydratedClientChoice } from "../../lib/client-choice-storage";
import {
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { VoiceProviderContext, selectedVoiceModel } from "../../lib/voice-preferences";
import { Mic, Square, X } from "../icons";
import { api, type ClientConnection } from "../../api";
import type { ShowAppToast } from "../../app/app-state";
import { canRecordVoice, startVoiceRecorder, type RecordedVoiceAudio, type VoiceRecorder } from "../../lib/voice-recorder";
import {
  cancelVoiceTranscription,
  startVoiceTranscription,
  subscribeVoiceSubmitRequest,
  subscribeVoiceTranscription,
  voiceTranscriptionActive,
  voiceTranscriptionSubmitRequested,
} from "../../lib/voice-transcription-job";
import {
  appendVoiceWaveformLevel,
  emptyVoiceWaveformLevels,
  VoiceRecordingWaveform,
} from "./VoiceRecordingWaveform";

type VoiceInputPhase = "idle" | "starting" | "recording";

type VoiceInputButtonProps = {
  provider?: string;
  connection: ClientConnection | null;
  buttonClassName: string;
  wrapperClassName?: string;
  disabled?: boolean;
  iconSize?: number;
  language?: string;
  onActiveChange?: (active: boolean) => void;
  showToast: ShowAppToast;
  onTranscript: (
    text: string,
    options: { submit: boolean },
  ) => Promise<void> | void;
  transcriptionChannelKey: string;
  submitLabel?: string;
};

const MAX_RECORDING_MS = 120_000;
const VOICE_SETUP_NOTICE_KEY = "openpond.voice.setupNoticeAcknowledged";
const VOICE_SETUP_NOTICE_MESSAGE =
  "Voice dictation runs locally with whisper.cpp. OpenPond downloads the selected model on first use if needed. You can change models in Settings → Voice.";

export function VoiceInputButton({
  provider,
  connection,
  buttonClassName,
  wrapperClassName = "",
  disabled = false,
  iconSize = 16,
  language = "en",
  onActiveChange,
  showToast,
  onTranscript,
  transcriptionChannelKey,
  submitLabel = "Send",
}: VoiceInputButtonProps) {
  const inheritedProvider = useContext(VoiceProviderContext);
  const recordingModel = useRef<ReturnType<typeof selectedVoiceModel>>(undefined);
  const recorderRef = useRef<VoiceRecorder | null>(null);
  const stopTimerRef = useRef<number | null>(null);
  const connectionRef = useRef(connection);
  const disabledRef = useRef(disabled);
  const phaseRef = useRef<VoiceInputPhase>("idle");
  const submitAfterStartRef = useRef(false);
  const setupNoticeAcknowledgedRef = useRef(readVoiceSetupNoticeAcknowledged());
  useHydratedClientChoice(() => { setupNoticeAcknowledgedRef.current = readVoiceSetupNoticeAcknowledged(); });
  connectionRef.current = connection;
  disabledRef.current = disabled;
  const [phase, setPhase] = useState<VoiceInputPhase>("idle");
  const mountedRef = useRef(false);
  const [waveformLevels, setWaveformLevels] = useState<number[]>(
    emptyVoiceWaveformLevels,
  );
  const subscribeToTranscription = useCallback(
    (listener: () => void) =>
      subscribeVoiceTranscription(transcriptionChannelKey, listener),
    [transcriptionChannelKey],
  );
  const getTranscriptionSnapshot = useCallback(
    () => voiceTranscriptionActive(transcriptionChannelKey),
    [transcriptionChannelKey],
  );
  const transcribing = useSyncExternalStore(
    subscribeToTranscription,
    getTranscriptionSnapshot,
    getTranscriptionSnapshot,
  );
  const getSubmitRequestedSnapshot = useCallback(
    () => voiceTranscriptionSubmitRequested(transcriptionChannelKey),
    [transcriptionChannelKey],
  );
  const submitRequested = useSyncExternalStore(
    subscribeToTranscription,
    getSubmitRequestedSnapshot,
    getSubmitRequestedSnapshot,
  );
  const transcriptionLabel = submitRequested
    ? `Transcribing, ${submitLabel.toLowerCase()} when ready`
    : "Transcribing";
  const busy = transcribing;
  const starting = phase === "starting";
  const recording = phase === "recording";
  const active = recording || transcribing;
  const acceptsSubmitRequest = starting || active;
  phaseRef.current = phase;

  const clearStopTimer = useCallback(() => {
    if (stopTimerRef.current !== null) {
      window.clearTimeout(stopTimerRef.current);
      stopTimerRef.current = null;
    }
  }, []);

  const cancelRecording = useCallback(async () => {
    clearStopTimer();
    const recorder = recorderRef.current;
    recorderRef.current = null;
    submitAfterStartRef.current = false;
    setPhase("idle");
    setWaveformLevels(emptyVoiceWaveformLevels());
    if (recorder) await recorder.cancel().catch(() => undefined);
  }, [clearStopTimer]);

  const transcribe = useCallback(
    async (audio: RecordedVoiceAudio, signal: AbortSignal, model: ReturnType<typeof selectedVoiceModel>) => {
      const currentConnection = connectionRef.current;
      if (!currentConnection) throw new Error("Voice input is still connecting.");
      const status = await api.voiceTranscriptionStatus(currentConnection, {
        signal,
      });
      if (!status.binaryPath) {
        throw new Error(status.installHint ?? "Install whisper.cpp to use dictation.");
      }
      const response = await api.transcribeVoice(currentConnection, {
        model,
        audioBase64: await blobToBase64(audio.blob),
        durationMs: Math.round(audio.durationMs),
        language,
        mimeType: "audio/wav",
      }, {
        signal,
      });
      return response.text;
    },
    [language],
  );

  const cancelTranscription = useCallback(() => {
    cancelVoiceTranscription(transcriptionChannelKey);
    setWaveformLevels(emptyVoiceWaveformLevels());
  }, [transcriptionChannelKey]);

  const stopAndTranscribe = useCallback(async (submit = false) => {
    clearStopTimer();
    const recorder = recorderRef.current;
    recorderRef.current = null;
    if (!recorder) return;
    setPhase("idle");
    setWaveformLevels(emptyVoiceWaveformLevels());
    const model = recordingModel.current;
    void startVoiceTranscription(
      transcriptionChannelKey,
      async (signal) => {
        const audio = await recorder.stop();
        if (signal.aborted) return;
        return transcribe(audio, signal, model);
      },
      (text, shouldSubmit) => onTranscript(text, { submit: shouldSubmit }),
      { submit },
    ).catch((error) => {
      if (error instanceof DOMException && error.name === "AbortError") return;
      showToast(voiceErrorMessage(error), "error");
    });
  }, [clearStopTimer, onTranscript, showToast, transcribe, transcriptionChannelKey]);

  const beginRecording = useCallback(async () => {
    if (!mountedRef.current || disabledRef.current) return;
    const currentConnection = connectionRef.current;
    if (!currentConnection) {
      showToast("Voice input is still connecting.", "error");
      return;
    }
    if (!canRecordVoice()) {
      showToast("Voice recording is not available in this browser.", "error");
      return;
    }
    recordingModel.current = selectedVoiceModel(provider ?? inheritedProvider);
    setPhase("starting");
    try {
      const desktopPermission = await window.openpond?.requestMicrophoneAccess?.();
      if (!mountedRef.current || disabledRef.current) {
        await cancelRecording();
        return;
      }
      if (desktopPermission === false) throw new Error("Microphone access is denied.");
      const recorder = await startVoiceRecorder({
        onAudioLevel: (level) => {
          setWaveformLevels((current) =>
            appendVoiceWaveformLevel(current, level),
          );
        },
      });
      if (!mountedRef.current || disabledRef.current) {
        await recorder.cancel();
        await cancelRecording();
        return;
      }
      recorderRef.current = recorder;
      setWaveformLevels(emptyVoiceWaveformLevels());
      setPhase("recording");
      if (submitAfterStartRef.current) {
        submitAfterStartRef.current = false;
        void stopAndTranscribe(true);
        return;
      }
      stopTimerRef.current = window.setTimeout(() => {
        void stopAndTranscribe(false);
      }, MAX_RECORDING_MS);
    } catch (error) {
      if (mountedRef.current) showToast(voiceErrorMessage(error), "error");
      await cancelRecording();
    }
  }, [cancelRecording, inheritedProvider, provider, showToast, stopAndTranscribe]);

  const startRecording = useCallback(() => {
    if (setupNoticeAcknowledgedRef.current) {
      void beginRecording();
      return;
    }

    showToast(VOICE_SETUP_NOTICE_MESSAGE, "info", {
      actionLabel: "Continue",
      onAction: () => {
        setupNoticeAcknowledgedRef.current = true;
        writeVoiceSetupNoticeAcknowledged();
        void beginRecording();
      },
    });
  }, [beginRecording, showToast]);

  useEffect(
    () =>
      subscribeVoiceSubmitRequest(transcriptionChannelKey, () => {
        if (recorderRef.current) {
          void stopAndTranscribe(true);
          return true;
        }
        if (phaseRef.current === "starting") {
          submitAfterStartRef.current = true;
          return true;
        }
        return false;
      }),
    [stopAndTranscribe, transcriptionChannelKey],
  );

  useEffect(() => {
    onActiveChange?.(acceptsSubmitRequest);
  }, [acceptsSubmitRequest, onActiveChange]);

  useEffect(
    () => () => onActiveChange?.(false),
    [onActiveChange],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      void cancelRecording();
    };
  }, [cancelRecording]);

  return (
    <span className={`voice-input-control ${wrapperClassName} ${starting ? "starting" : ""} ${recording ? "recording" : ""} ${transcribing ? "transcribing" : ""}`.trim()}>
      {active ? (
        <span className="voice-recording-strip">
          <span className="sr-only" role="status">
            {transcribing ? transcriptionLabel : "Recording voice"}
          </span>
          <button
            type="button"
            className="voice-recording-action cancel"
            aria-label={transcribing ? "Cancel transcription" : "Cancel dictation"}
            onClick={() => {
              if (transcribing) cancelTranscription();
              else void cancelRecording();
            }}
          >
            <X size={15} />
          </button>
          {transcribing ? (
            <>
              <span className="voice-transcribing-label" aria-hidden="true">
                {transcriptionLabel}
                <span className="voice-transcribing-dots">
                  <span>.</span>
                  <span>.</span>
                  <span>.</span>
                </span>
              </span>
              <span className="voice-recording-action-spacer" aria-hidden="true" />
            </>
          ) : (
            <>
              <VoiceRecordingWaveform levels={waveformLevels} />
              <button
                type="button"
                className="voice-recording-action stop"
                aria-label="Stop and transcribe"
                onClick={() => void stopAndTranscribe(false)}
              >
                <Square size={10} fill="currentColor" />
              </button>
            </>
          )}
        </span>
      ) : (
        <button
          type="button"
          className={`voice-input-trigger ${buttonClassName} ${starting ? "starting" : ""}`.trim()}
          aria-label={starting ? "Starting dictation" : "Dictate"}
          disabled={disabled || busy || starting}
          onClick={startRecording}
        >
          <Mic size={iconSize} />
        </button>
      )}
    </span>
  );
}

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    const chunk = bytes.subarray(offset, offset + 0x8000);
    binary += String.fromCharCode(...chunk);
  }
  return window.btoa(binary);
}

function voiceErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/NotAllowedError|Permission denied|denied/i.test(message)) {
    return "Microphone access is denied.";
  }
  if (/NotFoundError|Requested device not found/i.test(message)) {
    return "No microphone was found.";
  }
  return message || "Voice input failed.";
}

function readVoiceSetupNoticeAcknowledged(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return clientChoiceStorage.getItem(VOICE_SETUP_NOTICE_KEY) === "true";
  } catch {
    return false;
  }
}

function writeVoiceSetupNoticeAcknowledged(): void {
  if (typeof window === "undefined") return;
  try {
    clientChoiceStorage.setItem(VOICE_SETUP_NOTICE_KEY, "true");
  } catch {
    // Browsers can block storage; the in-memory ref still handles this session.
  }
}
