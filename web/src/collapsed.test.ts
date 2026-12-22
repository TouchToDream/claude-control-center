import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadCollapsed, toggleCollapsed } from './collapsed.ts'

test('a collapsed project stays collapsed after a reload and opens again', () => {
  const data = new Map<string, string>()
  const store = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  }

  assert.deepEqual(loadCollapsed(store), [])
  toggleCollapsed(store, toggleCollapsed(store, [], '/a'), '/b')
  assert.deepEqual(loadCollapsed(store), ['/a', '/b'])
  toggleCollapsed(store, loadCollapsed(store), '/a')
  assert.deepEqual(loadCollapsed(store), ['/b'])
})

test('broken storage means nothing is collapsed', () => {
  const store = { getItem: () => '{oops', setItem: () => { throw new Error('full') }, removeItem: () => undefined }

  assert.deepEqual(loadCollapsed(store), [])
  assert.deepEqual(toggleCollapsed(store, [], '/a'), ['/a'])
})
