import assert from 'node:assert/strict'
import test from 'node:test'
import { CELL_HEIGHT, CELL_WIDTH, ISLAND_LIMIT, layout, route } from './ground.ts'

const upTo = (count: number) => Array.from({ length: count }, (_, slot) => slot)

for (let count = 0; count <= ISLAND_LIMIT; count += 1) {
  test(`${count} islands fit the sea and do not overlap`, () => {
    const { islands, width, height, plaza } = layout(upTo(count))
    const centers = [plaza, ...islands.map(island => island.center)]

    assert.equal(islands.length, count)
    assert.ok(centers.every(({ x, y }) => x - CELL_WIDTH / 2 >= 0 && x + CELL_WIDTH / 2 <= width && y - CELL_HEIGHT / 2 >= 0 && y + CELL_HEIGHT / 2 <= height))
    assert.ok(centers.every((a, i) => centers.every((b, j) => i === j || Math.abs(a.x - b.x) >= CELL_WIDTH || Math.abs(a.y - b.y) >= CELL_HEIGHT)))
  })
}

test('a new project does not move the others inside the same grid', () => {
  assert.deepEqual(layout(upTo(4)).islands.map(island => island.center), layout(upTo(8)).islands.slice(0, 4).map(island => island.center))
})

test('no road to the plaza goes through a building', () => {
  for (const { hub, gate, places } of layout(upTo(ISLAND_LIMIT)).islands) {
    const door = gate[0] as { x: number; y: number }
    const isVertical = Math.abs(door.x - hub.x) < 1

    assert.ok(!isVertical || Math.sign(door.y - hub.y) !== Math.sign(places.command.y - hub.y))
  }
})

const island = layout([0]).islands[0] as ReturnType<typeof layout>['islands'][number]
const [exit, turn] = island.gate as [{ x: number; y: number }, { x: number; y: number }]
const plaza = { x: 1, y: 1 }
const desk = { x: 2, y: 2 }

test('the way to the plaza goes over the bridge', () => {
  assert.deepEqual(route(island, 'hub', 'plaza', [], plaza), [island.hub, exit, turn, plaza])
})

test('an answer that comes early turns a walker back without crossing the water', () => {
  assert.deepEqual(route(island, 'plaza', 'hub', [exit, turn, plaza], desk), [island.hub, desk])
  assert.deepEqual(route(island, 'plaza', 'hub', [turn, plaza], desk), [exit, island.hub, desk])
  assert.deepEqual(route(island, 'plaza', 'hub', [], desk), [turn, exit, island.hub, desk])
})

test('a walker on the bridge home changes the plan without leaving the bridge', () => {
  assert.deepEqual(route(island, 'hub', 'plaza', [exit, island.hub, desk], plaza), [turn, plaza])
  assert.deepEqual(route(island, 'hub', 'tests', [exit, island.hub, desk], desk).slice(0, 2), [exit, island.hub])
})
