export function cloudSourceUploadSummary(input: {
  branch: string;
  byteCount: number;
  cloudProjectId: string;
  fileCount: number;
  headCommit: string | null;
  skippedCount: number;
}): string {
  const commit = input.headCommit ? `local ${input.headCommit.slice(0, 7)}` : "no local commit";
  return [
    `Uploaded ${input.fileCount} file${input.fileCount === 1 ? "" : "s"} to OpenPond Git.`,
    `${formatByteCount(input.byteCount)}, ${input.skippedCount} skipped, ${commit}, ${input.branch}`,
    `Cloud project ${input.cloudProjectId} is ready for Hybrid or Cloud workspace use.`,
  ].join("\n");
}

function formatByteCount(value: number): string {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${Math.round(value / 1024)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}
