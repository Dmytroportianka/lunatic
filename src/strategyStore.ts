import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { z } from 'zod'
import { type Strategy, strategySchema, validateStrategy } from './strategy'

const storeFileSchema = z.object({ strategies: z.array(strategySchema) })

export class StrategyStoreError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'StrategyStoreError'
  }
}

/**
 * The user's saved strategies, on the user's VM only (plain JSON —
 * diffable, inspectable; nothing is uploaded anywhere). Pass a null
 * filePath for an in-memory store (tests, ephemeral sessions).
 * Writes are atomic (temp file + rename) and name-sorted, so the
 * file bytes are deterministic for a given set of strategies.
 */
export class StrategyStore {
  private strategies = new Map<string, Strategy>()

  constructor(private readonly filePath: string | null) {
    if (filePath !== null && existsSync(filePath)) {
      let raw: unknown
      try {
        raw = JSON.parse(readFileSync(filePath, 'utf-8'))
      } catch {
        throw new StrategyStoreError(`Strategy store at ${filePath} is not valid JSON — refusing to guess. Fix or remove the file.`)
      }
      const parsed = storeFileSchema.safeParse(raw)
      if (!parsed.success) {
        throw new StrategyStoreError(`Strategy store at ${filePath} failed validation: ${parsed.error.issues[0]?.message ?? 'invalid shape'} — refusing to guess.`)
      }
      for (const s of parsed.data.strategies) this.strategies.set(s.name, s)
    }
  }

  private persist(): void {
    if (this.filePath === null) return
    const sorted = [...this.strategies.values()].sort((a, b) => a.name.localeCompare(b.name))
    const dir = dirname(this.filePath)
    mkdirSync(dir, { recursive: true })
    const tmp = `${this.filePath}.tmp`
    writeFileSync(tmp, `${JSON.stringify({ strategies: sorted }, null, 2)}\n`, 'utf-8')
    renameSync(tmp, this.filePath)
  }

  list(): Strategy[] {
    return [...this.strategies.values()].sort((a, b) => a.name.localeCompare(b.name))
  }

  get(name: string): Strategy | null {
    return this.strategies.get(name) ?? null
  }

  save(raw: unknown): { strategy: Strategy; created: boolean } {
    const result = validateStrategy(raw)
    if (!result.ok) {
      throw new StrategyStoreError(`Invalid strategy: ${result.issues.join('; ')}`)
    }
    const created = !this.strategies.has(result.strategy.name)
    this.strategies.set(result.strategy.name, result.strategy)
    this.persist()
    return { strategy: result.strategy, created }
  }

  delete(name: string): boolean {
    const existed = this.strategies.delete(name)
    if (existed) this.persist()
    return existed
  }
}
