/**
 * Requests that CREATE a document and are being processed right now, so that the same request sent
 * twice (a double-clicked button) creates one record: the second caller gets the first one's result.
 * Held in this process only: two identical requests landing on different replicas are not merged.
 */
export class InFlightActions {
  private readonly pending = new Map<string, Promise<unknown>>();

  run<T>(key: string, execute: () => Promise<T>): Promise<T> {
    const running = this.pending.get(key);
    if (running) return running as Promise<T>;
    const started = execute().finally(() => this.pending.delete(key));
    this.pending.set(key, started);
    return started;
  }
}
