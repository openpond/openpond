/** Benchmark messages are frozen evidence. Only policy-visible user and
 * assistant text belongs in this transcript. */
export function BenchmarkCaseConversation({ messages }: { messages: readonly unknown[] }) {
  const dialogue = messages.flatMap((item, index) => {
    if (!item || typeof item !== "object" || !("role" in item)) return [];
    const { role } = item;
    if (role !== "user" && role !== "assistant") return [];
    const content = "content" in item ? item.content : undefined;
    const text = "text" in item && typeof item.text === "string" ? item.text
      : typeof content === "string" ? content : Array.isArray(content)
      ? content.flatMap(part => part?.type === "text" && typeof part.text === "string" ? [part.text] : []).join("\n")
      : "";
    return text.trim() ? [{ index, role, text }] : [];
  });
  if (!dialogue.some(message => message.role === "assistant")) return null;
  return <details className="evaluation-case-conversation">
    <summary>View conversation</summary>
    <ol aria-label="Retained Benchmark conversation">
      {dialogue.map(({ index, role, text }) => <li key={index}>
        <strong>{role === "assistant" ? "Assistant" : "User"}</strong>
        <pre>{text}</pre>
      </li>)}
    </ol>
  </details>;
}
