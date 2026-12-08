import { useState } from "react";

/**
 * The value, or while it is empty, the last non-empty value it had. For text
 * that should never blank out between two real values (the status bar's week
 * label while a page's data changes).
 */
export function useLastNonEmpty(value: string): string {
  const [last, setLast] = useState(value);
  // Adjusting state during render: React's pattern for state derived from props.
  if (value && value !== last) setLast(value);
  return value || last;
}
