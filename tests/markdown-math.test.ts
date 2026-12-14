import { createElement } from "react";
import { renderToReadableStream } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { renderableStreamingMarkdown } from "../apps/web/src/components/chat/MarkdownBlocks";
import { MarkdownText } from "../apps/web/src/components/chat/MarkdownText";
import { streamingMarkdownSegments } from "../apps/web/src/components/chat/StreamingMarkdownText";

async function renderMarkdown(content: string) {
  const stream = await renderToReadableStream(createElement(MarkdownText, { content }));
  await stream.allReady;
  return new Response(stream).text();
}

describe("markdown math rendering", () => {
  // Two currency amounts previously swallowed the intervening accounting prose
  // as LaTeX. Preserve the amounts without disabling legitimate inline math.
  test("currency amounts stay literal beside dollar-delimited formulas", async () => {
    const markup = await renderMarkdown(
      "Cost: **$0** confirmed; final cost unknown. **$0.00305152** held. Formula $2x + 1$ and \\(A\\).",
    );
    expect(markup.match(/<math\b/g)).toHaveLength(2);
    expect(markup).toContain("<strong>$0</strong>");
    expect(markup).toContain("<strong>$0.00305152</strong>");
  });
  test("typesets inline and centered display LaTeX without exposing delimiters", async () => {
    const markup = await renderMarkdown([
      "Training adapts \\(A\\) and \\(B\\).",
      "",
      "\\[",
      "W' = W + \\frac{\\alpha}{r}BA",
      "\\]",
    ].join("\n"));

    expect(markup.match(/<math\b/g)).toHaveLength(3);
    expect(markup).toContain('display="block"');
    expect(markup).toContain("mfrac");
    expect(markup).not.toContain("\\[");
    expect(markup).not.toContain("\\]");

    const streaming = "Before.\n\n\\[\na + b\n\nc + d";
    expect(renderableStreamingMarkdown(streaming, false)).toBe("Before.\n\n");
    expect(streamingMarkdownSegments(streaming, false)).toEqual({
      finalized: "Before.\n\n",
      mutable: "\\[\na + b\n\nc + d",
    });
  });
});
