/** Saves JSON as a file download. */
export function downloadJson(filename: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** A filesystem-friendly timestamp, e.g. 2026-12-13T18-40-02. */
export const stamp = (): string => new Date().toISOString().slice(0, 19).replaceAll(':', '-');
