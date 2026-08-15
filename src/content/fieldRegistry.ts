// In-memory registry of extracted field ids -> live DOM elements, kept in the
// content script's execution context so the filler can look elements back up
// directly instead of re-querying the DOM by a generated selector (§6.3).
// Not persisted. Rebuilt each extraction pass.

const registry = new Map<string, HTMLElement>();

export function registerField(fieldId: string, el: HTMLElement): void {
  registry.set(fieldId, el);
}

export function getField(fieldId: string): HTMLElement | undefined {
  return registry.get(fieldId);
}

export function hasField(fieldId: string): boolean {
  return registry.has(fieldId);
}

export function clearRegistry(): void {
  registry.clear();
}

export function registrySize(): number {
  return registry.size;
}
