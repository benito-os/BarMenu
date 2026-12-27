type QueueIds = ReadonlyArray<{ id: string }>;

/** The selected ids whose orders are still in the queue. */
export function liveSelection(selectedIds: ReadonlySet<string>, queue: QueueIds): Set<string> {
  const queued = new Set(queue.map((o) => o.id));
  return new Set(Array.from(selectedIds).filter((id) => queued.has(id)));
}

export function allSelected(selection: ReadonlySet<string>, queue: QueueIds): boolean {
  return queue.length > 0 && queue.every((o) => selection.has(o.id));
}
