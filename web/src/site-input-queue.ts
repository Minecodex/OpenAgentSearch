type Entry = {
  value: Record<string, unknown>;
  generation: number;
  resolve: () => void;
  reject: (error: unknown) => void;
};
// Mouse motion is coalesced, but down/up, keys and text keep their order. Once a
// connection or task is replaced, no queued input can migrate to its successor.
export class SiteInputQueue {
  private pending: Entry[] = [];
  private generation = 0;
  private running = false;
  private active?: AbortController;
  private send: (value: Record<string, unknown>, signal: AbortSignal) => Promise<unknown>;
  constructor(send: (value: Record<string, unknown>, signal: AbortSignal) => Promise<unknown>) { this.send = send; }
  push(value: Record<string, unknown>): Promise<void> {
    return new Promise((resolve, reject) => {
      const previous = this.pending.at(-1);
      if (value.kind === "pointer" && value.phase === "move" && previous?.value.kind === "pointer" && previous.value.phase === "move") {
        previous.resolve();
        this.pending.pop();
      }
      this.pending.push({ value, generation: this.generation, resolve, reject });
      void this.drain();
    });
  }
  invalidate() {
    this.generation++;
    this.active?.abort();
    for (const item of this.pending.splice(0)) item.resolve();
  }
  private async drain() {
    if (this.running) return;
    this.running = true;
    try {
      while (this.pending.length) {
        const item = this.pending.shift()!;
        if (item.generation !== this.generation) { item.resolve(); continue; }
        const controller = new AbortController();
        this.active = controller;
        try {
          await this.send(item.value, controller.signal);
          item.resolve();
        } catch (error) {
          if (controller.signal.aborted) item.resolve();
          else { this.invalidate(); item.reject(error); }
        } finally {
          if (this.active === controller) this.active = undefined;
        }
      }
    } finally {
      this.running = false;
    }
  }
}
