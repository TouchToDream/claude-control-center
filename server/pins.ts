import { mkdirSync, readFileSync, renameSync, rmdirSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const LOCK_TRIES = 20
const LOCK_WAIT_MS = 50
const LOCK_STALE_MS = 10_000

function pause(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

function acquire(lock: string): boolean {
  for (let attempt = 0; attempt < LOCK_TRIES; attempt += 1) {
    try {
      mkdirSync(lock)

      return true
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
        return false
      }

      const isStale = Date.now() - (statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? 0) > LOCK_STALE_MS

      if (isStale) {
        return true
      }

      pause(LOCK_WAIT_MS)
    }
  }

  return false
}

function readPins(path: string): string[] | null {
  try {
    const stored: unknown = JSON.parse(readFileSync(path, 'utf8'))

    return Array.isArray(stored) && stored.every(id => typeof id === 'string') ? stored : null
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? [] : null
  }
}

export function setPinned(sessionId: string, isPinned: boolean, directory = join(homedir(), '.claude', 'jobs')): boolean {
  const path = join(directory, 'pins.json')
  const lock = `${path}.lock`
  const id = sessionId.slice(0, 8)

  if (!acquire(lock)) {
    return false
  }

  try {
    const pins = readPins(path)

    if (pins === null) {
      return false
    }

    if (pins.includes(id) !== isPinned) {
      const next = isPinned ? [...pins, id] : pins.filter(pin => pin !== id)

      writeFileSync(`${path}.ccc`, `${JSON.stringify(next, null, 2)}\n`)
      renameSync(`${path}.ccc`, path)
    }

    return true
  } catch {
    return false
  } finally {
    try {
      rmdirSync(lock)
    } catch {}
  }
}
