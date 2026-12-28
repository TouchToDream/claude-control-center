import type { Place } from './beings.ts'

export type Point = { x: number; y: number }
type Tile = readonly [number, number]
export type Rect = readonly [number, number, number, number]
type Biome = { fill: Tile; path: Tile; trees: readonly Rect[]; small: readonly Tile[] }
type Houses = { read: Rect; edit: Rect; command: Rect; rest: Rect }
export type Island = { index: number; center: Point; hub: Point; places: Record<Exclude<Place, 'hub' | 'plaza'>, Point>; gate: Point[]; houses: Houses }
export type World = { width: number; height: number; inner: number; plaza: Point; islands: Island[]; paths: [Point, Point][]; boats: Point[] }
export type Prop = Point & { rect: Rect }
export type Ground = { canvas: HTMLCanvasElement; props: Prop[]; ripples: Point[] }

export const CELL_WIDTH = 356
export const CELL_HEIGHT = 250
const PADDING = 190
const CELLS: readonly Tile[] = [[0, 0], [2, 0], [0, 2], [2, 2], [1, 0], [1, 2], [0, 1], [2, 1], [-1, 0], [3, 0], [-1, 2], [3, 2], [-1, 1], [3, 1]]
const LOOKS = [0, 1, 2, 3, 4, 5, 4, 5, 2, 3, 1, 0, 5, 2]
const BOAT_CELLS = [6, 7]

export const NEAR_ISLANDS = 8
export const ISLAND_LIMIT = CELLS.length

const BIOMES: readonly Biome[] = [
  { fill: [0, 12], path: [1, 8], trees: [[0, 0, 2, 2], [16, 0, 2, 2], [3, 18, 3, 3]], small: [[0, 11], [1, 11], [3, 11], [2, 10]] },
  { fill: [11, 5], path: [12, 1], trees: [[14, 0, 2, 2], [0, 18, 3, 3]], small: [[6, 11], [3, 11], [2, 11]] },
  { fill: [0, 19], path: [1, 15], trees: [[8, 0, 2, 2], [10, 0, 2, 2], [6, 18, 3, 3]], small: [[10, 12], [5, 12], [4, 12]] },
  { fill: [0, 5], path: [1, 1], trees: [[9, 18, 3, 3], [13, 8, 2, 2]], small: [[15, 9], [17, 13], [18, 13]] },
  { fill: [11, 19], path: [12, 15], trees: [[4, 0, 2, 2], [16, 8, 2, 2], [15, 10, 2, 2]], small: [[17, 17], [18, 17], [4, 14], [5, 14]] },
  { fill: [11, 12], path: [12, 8], trees: [[2, 0, 2, 2], [6, 0, 2, 2], [6, 8, 2, 2]], small: [[0, 10], [4, 11], [5, 11]] },
]

const HOUSES: readonly Houses[] = [
  { read: [0, 0, 4, 3], edit: [26, 0, 3, 3], command: [19, 0, 4, 3], rest: [0, 7, 3, 3] },
  { read: [12, 0, 4, 3], edit: [16, 0, 3, 3], command: [8, 0, 4, 3], rest: [3, 8, 3, 2] },
  { read: [6, 11, 3, 3], edit: [0, 11, 3, 3], command: [29, 0, 4, 4], rest: [3, 11, 3, 3] },
  { read: [4, 0, 4, 3], edit: [23, 0, 3, 3], command: [16, 0, 3, 3], rest: [3, 8, 3, 2] },
  { read: [29, 0, 4, 4], edit: [19, 19, 3, 3], command: [26, 0, 3, 3], rest: [0, 7, 3, 3] },
  { read: [25, 14, 4, 5], edit: [19, 19, 3, 3], command: [19, 0, 4, 3], rest: [3, 8, 3, 2] },
]

const biomeOf = (index: number) => BIOMES[LOOKS[index] as number] as Biome

export function layout(slots: readonly number[]): World {
  const isWide = slots.some(slot => slot >= NEAR_ISLANDS)
  const columns = isWide ? 5 : 3
  const first = isWide ? -1 : 0
  const inner = CELL_WIDTH * columns + 24
  const centerOf = ([column, row]: Tile): Point => ({ x: PADDING + 12 + CELL_WIDTH * (column - first + 0.5), y: 26 + CELL_HEIGHT * (row + 0.5) })
  const plaza = centerOf([1, 1])
  const paths: [Point, Point][] = []

  const islands = slots.map((index): Island => {
    const cell = CELLS[index] as Tile
    const [column, row] = cell
    const center = centerOf(cell)
    const at = (x: number, y: number): Point => ({ x: center.x + x, y: center.y + y })
    const isBeside = row === 1 && (column === 0 || column === 2)
    const exitsUp = row === 2 || (row === 1 && !isBeside)
    const places = { read: at(-104, -34), edit: at(104, -34), command: exitsUp ? at(0, 62) : at(0, -44), tests: at(-104, 62), rest: at(104, 62) }
    const door = isBeside ? at(column === 0 ? CELL_WIDTH / 2 : -CELL_WIDTH / 2, 6) : at(0, exitsUp ? -CELL_HEIGHT / 2 : CELL_HEIGHT / 2)
    const gate = isBeside || column === 1 ? [door] : [door, { x: plaza.x, y: door.y }]
    const island = { index, center, hub: at(0, 14), places, gate, houses: HOUSES[LOOKS[index] as number] as Houses }

    for (const place of Object.values(places)) {
      paths.push([island.hub, { x: place.x, y: place.y + 14 }])
    }

    const chain = [island.hub, ...gate, plaza]

    chain.slice(1).forEach((point, step) => paths.push([chain[step] as Point, point]))

    return island
  })

  return {
    width: inner + PADDING * 2,
    height: CELL_HEIGHT * 3 + 34,
    inner,
    plaza,
    islands,
    paths,
    boats: BOAT_CELLS.filter(cell => !slots.includes(cell)).map(cell => centerOf(CELLS[cell] as Tile)),
  }
}

export function route({ hub, gate, places }: Pick<Island, 'hub' | 'gate' | 'places'>, at: Place, place: Place, path: readonly Point[], goal: Point): Point[] {
  const door = (key: Place): Point[] => (key === 'hub' || key === 'plaza' ? [] : [{ x: places[key].x, y: places[key].y + 20 }])
  const isAhead = (point: Point) => path.some(next => Math.hypot(next.x - point.x, next.y - point.y) < 1)
  const passed = gate.filter(point => !isAhead(point))

  if (at === 'plaza') {
    return [...passed.reverse(), hub, ...door(place), goal]
  }

  if (place !== 'plaza') {
    return passed.length < gate.length ? [...path.filter(point => gate.some(step => Math.hypot(step.x - point.x, step.y - point.y) < 1)), hub, ...door(place), goal] : [...door(at), hub, ...door(place), goal]
  }

  return passed.length < gate.length ? [...passed, goal] : [...door(at), hub, ...gate, goal]
}

function hash(x: number, y: number): number {
  let value = Math.imul(x, 374761393) + Math.imul(y, 668265263)

  value = Math.imul(value ^ (value >>> 13), 1274126177)

  return ((value ^ (value >>> 16)) >>> 0) / 4294967295
}

function noise(x: number, y: number): number {
  const left = Math.floor(x)
  const top = Math.floor(y)
  const fx = x - left
  const fy = y - top
  const u = fx * fx * (3 - 2 * fx)
  const v = fy * fy * (3 - 2 * fy)

  return (hash(left, top) * (1 - u) + hash(left + 1, top) * u) * (1 - v) + (hash(left, top + 1) * (1 - u) + hash(left + 1, top + 1) * u) * v
}

function seeded(): () => number {
  let seed = 7

  return () => {
    seed = (seed * 16807) % 2147483647

    return seed / 2147483647
  }
}

function shoreOf(world: World, x: number, y: number): [number, number] {
  const wobble = (noise(x / 22, y / 22) - 0.5) * 22 + (noise(x / 6, y / 6) - 0.5) * 6
  const plaza = Math.hypot((x - world.plaza.x) / 1.25, y - world.plaza.y) - 82 + wobble * 0.4
  let best = Infinity
  let owner = -1

  for (const { index, center } of world.islands) {
    const dx = Math.abs(x - center.x) - CELL_WIDTH / 2 + 63
    const dy = Math.abs(y - center.y) - CELL_HEIGHT / 2 + 61
    const distance = Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - 46 + wobble

    if (distance < best) {
      best = distance
      owner = index
    }
  }

  return plaza < best ? [plaza, -1] : [best, owner]
}

function roadAt(world: World, x: number, y: number): [number, number] {
  let best = Infinity
  let along = 0

  for (const [a, b] of world.paths) {
    if (x < Math.min(a.x, b.x) - 24 || x > Math.max(a.x, b.x) + 24 || y < Math.min(a.y, b.y) - 24 || y > Math.max(a.y, b.y) + 24) {
      continue
    }

    const dx = b.x - a.x
    const dy = b.y - a.y
    const length = Math.hypot(dx, dy) || 1
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (length * length)))
    const distance = Math.hypot(x - a.x - dx * t, y - a.y - dy * t)

    if (distance < best) {
      best = distance
      along = t * length
    }
  }

  for (const { hub } of world.islands) {
    best = Math.min(best, Math.hypot(x - hub.x, (y - hub.y) * 1.3) - 16)
  }

  return [best, along]
}

type Color = readonly [number, number, number]

const mix = (from: Color, to: Color, share: number): Color => [
  from[0] * (1 - share) + to[0] * share,
  from[1] * (1 - share) + to[1] * share,
  from[2] * (1 - share) + to[2] * share,
]

const OPEN_WATER: Color = [104, 214, 236]

function plazaStone(world: World, x: number, y: number): Color {
  const dx = (x - world.plaza.x) / 1.25
  const dy = y - world.plaza.y
  const ring = Math.hypot(dx, dy)
  const angle = Math.atan2(dy, dx)
  const row = Math.floor(ring / 11)
  const brick = (((angle * Math.round(ring / 11) * 1.9 + row) % 1.6) + 1.6) % 1.6

  return ring % 11 < 1.1 || brick < 0.12 ? [158, 124, 92] : mix([222, 196, 152], [198, 168, 124], hash(row, Math.floor(angle * 6)))
}

function waterColor(shore: number, road: number, along: number, x: number, y: number): Color {
  if (road < 8.5) {
    return road > 6.8 ? [96, 48, 36] : along % 6 < 1 ? [176, 92, 52] : road > 5.4 ? [214, 122, 66] : [246, 162, 88]
  }

  const swell = noise(x / 16 + 40, y / 9)

  if (shore < 7.5) {
    return shore < 5 ? [150, 82, 56] : [255, 255, 255]
  }

  return shore < 17 + swell * 6 ? [116, 180, 208] : swell > 0.74 && y % 5 < 2 ? [168, 240, 248] : OPEN_WATER
}

export async function paintGround(world: World, floor: HTMLImageElement, isStale: () => boolean): Promise<Ground | null> {
  const { width, height } = world
  const source = document.createElement('canvas')

  source.width = floor.width
  source.height = floor.height

  const sourceContext = source.getContext('2d') as CanvasRenderingContext2D

  sourceContext.drawImage(floor, 0, 0)

  const pixels = sourceContext.getImageData(0, 0, floor.width, floor.height).data
  const tile = ([column, row]: Tile, x: number, y: number): Color => {
    const at = ((row * 16 + (y & 15)) * floor.width + column * 16 + (x & 15)) * 4

    return [pixels[at] as number, pixels[at + 1] as number, pixels[at + 2] as number]
  }

  const canvas = document.createElement('canvas')

  canvas.width = width
  canvas.height = height

  const context = canvas.getContext('2d') as CanvasRenderingContext2D
  const image = context.createImageData(width, height)
  let sliceStart = performance.now()

  for (let y = 0; y < height; y += 1) {
    if (performance.now() - sliceStart > 12) {
      await new Promise(resolve => setTimeout(resolve))

      if (isStale()) {
        return null
      }

      sliceStart = performance.now()
    }

    for (let x = 0; x < width; x += 1) {
      const [shore, owner] = shoreOf(world, x, y)
      const [road, along] = roadAt(world, x, y)
      let color: Color

      if (shore >= 0) {
        color = waterColor(shore, road, along, x, y)
      } else {
        const biome = biomeOf(Math.max(0, owner))
        const variant = hash(x >> 4, y >> 4)
        const detail = variant > 0.72 ? Math.min(4, 1 + Math.floor((variant - 0.72) / 0.07)) : 0
        const edge = road - 8 + (noise(x / 4 + 90, y / 4) - 0.5) * 4

        color = edge < 0 ? tile(biome.path, x, y) : tile([biome.fill[0] + detail, biome.fill[1]], x, y)

        if (edge < 0 && edge > -1.3) {
          color = mix(color, [90, 50, 30], 0.35)
        }

        if (owner === -1 && shore < -5) {
          color = plazaStone(world, x, y)
        }

        if (shore > -2.2) {
          color = mix(color, [250, 236, 190], 0.7)
        }
      }

      const at = (y * width + x) * 4

      image.data[at] = color[0]
      image.data[at + 1] = color[1]
      image.data[at + 2] = color[2]
      image.data[at + 3] = 255
    }
  }

  context.putImageData(image, 0, 0)

  return { canvas, props: plant(world), ripples: ripplesOf(world, image.data) }
}

function ripplesOf(world: World, data: Uint8ClampedArray): Point[] {
  return Array.from({ length: 110 }, (_, index) => ({ x: (index * 211) % world.width, y: (index * 137) % world.height })).filter(({ x, y }) => {
    const at = (y * world.width + x) * 4

    return data[at] === OPEN_WATER[0] && data[at + 1] === OPEN_WATER[1]
  })
}

function isOccupied(world: World, x: number, y: number): boolean {
  return world.islands.some(({ places }) => {
    const isAtHouse = [places.read, places.edit, places.command].some(place => Math.abs(x - place.x) < 58 && y > place.y - 66 && y < place.y + 46)
    const isAtTests = Math.abs(x - places.tests.x) < 56 && y > places.tests.y - 40 && y < places.tests.y + 48
    const isAtRest = x > places.rest.x - 96 && x < places.rest.x + 68 && y > places.rest.y - 38 && y < places.rest.y + 78

    return isAtHouse || isAtTests || isAtRest
  })
}

function plant(world: World): Prop[] {
  const random = seeded()
  const props: Prop[] = []

  for (let gridY = 8; gridY < world.height + 10; gridY += 17) {
    for (let gridX = 6; gridX < world.width; gridX += 21) {
      const x = gridX + (random() - 0.5) * 12
      const y = gridY + (random() - 0.5) * 9
      const roll = random()
      const [shore, owner] = shoreOf(world, x, y - 5)

      if (owner === -1 || shore >= -6 || roadAt(world, x, y - 4)[0] < 20 || isOccupied(world, x, y)) {
        continue
      }

      const { trees, small } = biomeOf(owner)

      if (shore > -34 && roll > 0.42) {
        props.push({ x, y, rect: trees[Math.floor(random() * trees.length)] as Rect })
      } else if (roll > 0.3) {
        const [column, row] = small[Math.floor(random() * small.length)] as Tile

        props.push({ x, y, rect: [column, row, 1, 1] })
      }
    }
  }

  return props
}
