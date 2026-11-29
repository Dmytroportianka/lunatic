import { describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

function git(cwd: string, ...args: string[]): string {
  const result = spawnSync('git', args, { cwd, encoding: 'utf-8' })
  if (result.status !== 0) {
    throw new Error(`git ${args.join(' ')} failed in ${cwd}: ${result.stderr}`)
  }
  return result.stdout.trim()
}

describe('periodic update checker', () => {
  test('reports an available update, then refuses to touch a dirty clone', () => {
    const base = mkdtempSync(join(tmpdir(), 'lunatic-update-check-'))
    const remote = join(base, 'remote.git')
    const source = join(base, 'source')
    const clone = join(base, 'clone')

    // Pin the branch name: the host's init.defaultBranch differs
    // between machines (main vs master), and a bare repo whose HEAD
    // points at a nonexistent branch makes the clone empty — the
    // checker then reports UP_TO_DATE for the wrong reason.
    git(base, 'init', '--bare', '--initial-branch=main', remote)
    git(base, 'init', '--initial-branch=main', source)
    git(source, 'config', 'user.name', 'Lunatic Test')
    git(source, 'config', 'user.email', 'test@example.invalid')
    writeFileSync(join(source, 'version.txt'), 'one\n')
    git(source, 'add', 'version.txt')
    git(source, 'commit', '-m', 'one')
    git(source, 'branch', '-M', 'main')
    git(source, 'remote', 'add', 'origin', remote)
    git(source, 'push', '-u', 'origin', 'main')
    git(base, 'clone', remote, clone)

    writeFileSync(join(source, 'version.txt'), 'two\n')
    git(source, 'add', 'version.txt')
    git(source, 'commit', '-m', 'two')
    git(source, 'push')

    const script = new URL('../scripts/check-update.sh', import.meta.url).pathname
    const available = spawnSync('bash', [script, clone], { encoding: 'utf-8' })
    expect(available.status).toBe(0)
    expect(available.stdout).toContain('UPDATE_AVAILABLE behind=1')

    writeFileSync(join(clone, 'version.txt'), 'local change\n')
    const dirty = spawnSync('bash', [script, clone], { encoding: 'utf-8' })
    expect(dirty.status).toBe(3)
    expect(dirty.stdout).toContain('LOCAL_CHANGES')
  })

  test('SKILL.md requires session-start and 24-hour checks', () => {
    const skill = readFileSync(new URL('../SKILL.md', import.meta.url), 'utf-8').replace(/[>\s]+/g, ' ')
    expect(skill).toContain('scripts/check-update.sh')
    expect(skill).toContain('at every new agent session')
    expect(skill).toContain('24 hours have passed')
    expect(skill).toContain('git pull --ff-only')
    expect(skill).toContain('Never use reset, stash, force pull or checkout')
  })
})
