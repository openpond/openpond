type ClientDiagnosticPayload = {
  message: string;
  surface: string;
  stack?: string | null;
  context?: Record<string, unknown>;
};

export function rendererDiagnosticPayload(payload: unknown): ClientDiagnosticPayload {
  const record = asRecord(payload);
  const nestedError = asRecord(record.error);
  const reason = record.reason;
  const reasonRecord = asRecord(reason);
  const message =
    stringValue(record.message) ??
    stringValue(nestedError.message) ??
    stringValue(reasonRecord.message) ??
    stringValue(reason) ??
    "Renderer error";
  return {
    message: message.slice(0, 4000),
    surface: "renderer",
    stack: (stringValue(nestedError.stack) ?? stringValue(reasonRecord.stack))?.slice(0, 12000) ?? null,
    context: {
      type: stringValue(record.type),
      filename: stringValue(record.filename),
      lineno: numberValue(record.lineno),
      colno: numberValue(record.colno),
      errorName: stringValue(nestedError.name) ?? stringValue(reasonRecord.name),
    },
  };
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function numberValue(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
