export class RateLimit {
  readonly #buckets = new Map<string, { count: number; until: number }>();

  constructor(readonly maximum: number, readonly windowMs: number, readonly capacity = 10_000) {}

  allow(key: string, now = Date.now()): boolean {
    const current = this.#buckets.get(key);
    if (current && now < current.until) {
      if (current.count >= this.maximum) return false;
      current.count++;
      return true;
    }
    if (this.#buckets.size >= this.capacity) {
      for (const [id, bucket] of this.#buckets) {
        if (now >= bucket.until) this.#buckets.delete(id);
      }
      if (this.#buckets.size >= this.capacity) return false;
    }
    this.#buckets.set(key, { count: 1, until: now + this.windowMs });
    return true;
  }
}
