// Encode controls even on read-only commands. Preserve the original values
// for JSON consumers while keeping terminal direction and line breaks local.
export function displayJson(value: unknown, compact = false) {
  return JSON.stringify(value, null, compact ? undefined : 2).replace(
    /[\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/gu,
    (ch) => "\\u" + ch.charCodeAt(0).toString(16).padStart(4, "0"),
  );
}
