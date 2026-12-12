type VoiceTranscriptionJob = {
  controller: AbortController;
  submitRequested: boolean;
};

const jobs = new Map<string, VoiceTranscriptionJob>();
const listeners = new Map<string, Set<() => void>>();
const submitRequestListeners = new Map<string, Set<() => boolean>>();

function publish(channelKey: string) {
  for (const listener of listeners.get(channelKey) ?? []) listener();
}

export function voiceTranscriptionActive(channelKey: string): boolean {
  return jobs.has(channelKey);
}

export function voiceTranscriptionSubmitRequested(channelKey: string): boolean {
  return jobs.get(channelKey)?.submitRequested ?? false;
}

export function subscribeVoiceTranscription(
  channelKey: string,
  listener: () => void,
): () => void {
  const channelListeners = listeners.get(channelKey) ?? new Set<() => void>();
  channelListeners.add(listener);
  listeners.set(channelKey, channelListeners);
  return () => {
    channelListeners.delete(listener);
    if (channelListeners.size === 0) listeners.delete(channelKey);
  };
}

export function cancelVoiceTranscription(channelKey: string) {
  const job = jobs.get(channelKey);
  if (!job) return;
  jobs.delete(channelKey);
  job.controller.abort();
  publish(channelKey);
}

export function subscribeVoiceSubmitRequest(
  channelKey: string,
  listener: () => boolean,
): () => void {
  const channelListeners =
    submitRequestListeners.get(channelKey) ?? new Set<() => boolean>();
  channelListeners.add(listener);
  submitRequestListeners.set(channelKey, channelListeners);
  return () => {
    channelListeners.delete(listener);
    if (channelListeners.size === 0) submitRequestListeners.delete(channelKey);
  };
}

export function requestVoiceInputSubmit(channelKey: string): boolean {
  const job = jobs.get(channelKey);
  if (job) {
    if (!job.submitRequested) {
      job.submitRequested = true;
      publish(channelKey);
    }
    return true;
  }
  for (const listener of submitRequestListeners.get(channelKey) ?? []) {
    if (listener()) return true;
  }
  return false;
}

export function startVoiceTranscription(
  channelKey: string,
  transcribe: (signal: AbortSignal) => Promise<string | undefined>,
  onTranscript: (text: string, submit: boolean) => Promise<void> | void,
  options: { submit?: boolean } = {},
): Promise<void> {
  const previousJob = jobs.get(channelKey);
  const controller = new AbortController();
  const job: VoiceTranscriptionJob = {
    controller,
    submitRequested: options.submit ?? false,
  };
  jobs.set(channelKey, job);
  previousJob?.controller.abort();
  const result = Promise.resolve()
    .then(() => {
      if (controller.signal.aborted) return;
      return transcribe(controller.signal);
    })
    .then((text) => {
      if (text === undefined || jobs.get(channelKey) !== job) return;
      jobs.delete(channelKey);
      try {
        return onTranscript(text, job.submitRequested);
      } finally {
        // Let the composer consume the Send or Queue intent before notifying the UI.
        publish(channelKey);
      }
    })
    .catch((error) => {
      if (controller.signal.aborted) return;
      throw error;
    })
    .finally(() => {
      if (jobs.get(channelKey) !== job) return;
      jobs.delete(channelKey);
      publish(channelKey);
    });
  publish(channelKey);
  return result;
}
