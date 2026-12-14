import { lazy, Suspense } from "react";

const TypesetMath = lazy(() => import("./TypesetMath"));

// Keep the rest of the message visible while the first formula loads KaTeX.
export function MarkdownMath({ display, source }: { display?: boolean; source: string }) {
  const Tag = display ? "div" : "span";
  return (
    <Suspense fallback={<Tag>{source}</Tag>}>
      <TypesetMath display={display} source={source} />
    </Suspense>
  );
}
