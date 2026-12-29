/**
 * localStorage that never throws. Storage can be blocked (some private modes,
 * embedded browsers, quota), and the respondent flow must keep working in
 * place. Writes fall back to an in-memory map that lasts only as long as the
 * page, and `setStrict` tells callers whether the value really reached storage
 * (needed before a full-page navigation, where memory would be lost).
 *
 * The auth token has its own guarded helper in lib/api.ts.
 */
const memory = new Map<string, string>();

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function getItem(key: string): string | null {
  const s = storage();
  if (s) {
    try {
      const value = s.getItem(key);
      if (value !== null) return value;
    } catch {
      // fall through to memory
    }
  }
  return memory.get(key) ?? null;
}

/** Writes to storage, or to memory when storage fails. Returns true when persisted. */
export function setItem(key: string, value: string): boolean {
  if (setStrict(key, value)) {
    memory.delete(key);
    return true;
  }
  memory.set(key, value);
  return false;
}

/** Writes to storage only. Never touches the memory fallback. */
export function setStrict(key: string, value: string): boolean {
  const s = storage();
  if (!s) return false;
  try {
    s.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function removeItem(key: string): void {
  memory.delete(key);
  const s = storage();
  if (!s) return;
  try {
    s.removeItem(key);
  } catch {
    // nothing to do
  }
}

/** Keys (storage and memory) that start with the prefix. */
export function keysWithPrefix(prefix: string): string[] {
  const found = new Set<string>();
  for (const key of memory.keys()) if (key.startsWith(prefix)) found.add(key);
  const s = storage();
  if (s) {
    try {
      for (let i = 0; i < s.length; i += 1) {
        const key = s.key(i);
        if (key && key.startsWith(prefix)) found.add(key);
      }
    } catch {
      // ignore
    }
  }
  return [...found];
}

/** Test helper. */
export function __resetMemoryStorage(): void {
  memory.clear();
}
