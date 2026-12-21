export const accessLabels = { read: "Read only", write: "Read and write" };

export function AccessBadge({ mode }: { mode: keyof typeof accessLabels }) {
  return <span className={mode === "write" ? "fc-chip" : "fc-chip fc-chip-muted"}>{accessLabels[mode]}</span>;
}
