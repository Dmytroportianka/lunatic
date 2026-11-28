export class TtlCache<T> {
  private readonly entries = new Map<string, { value: T; expiresAt: number }>()
  constructor(
    private readonly ttlMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  get(key: string): T | undefined {
    if (this.ttlMs <= 0) return undefined
    const entry = this.entries.get(key)
    if (entry === undefined) return undefined
    if (this.now() >= entry.expiresAt) {
      this.entries.delete(key)
      return undefined
    }
    return entry.value
  }

  set(key: string, value: T): void {
    if (this.ttlMs <= 0) return
    this.entries.set(key, { value, expiresAt: this.now() + this.ttlMs })
  }

  clear(): void {
    this.entries.clear()
  }
}
