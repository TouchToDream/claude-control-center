import type { Snapshot } from '../model.ts'
import { assignSlots, beingsOf, byUrgency, FULL_CONTEXT, placeOf, settle, toneOf } from './beings.ts'
import type { Being, Place, Slots, Steady, Tone } from './beings.ts'
import { drawClawd } from './clawd.ts'
import type { Figure } from './clawd.ts'
import { CELL_HEIGHT, CELL_WIDTH, ISLAND_LIMIT, layout, NEAR_ISLANDS, paintGround, route } from './ground.ts'
import type { Ground, Island, Point, Rect, World } from './ground.ts'
import boatUrl from './tiles/Boat.png?inline'
import elementUrl from './tiles/TilesetElement.png?inline'
import floorUrl from './tiles/TilesetFloor.png?inline'
import houseUrl from './tiles/TilesetHouse.png?inline'
import natureUrl from './tiles/TilesetNature.png?inline'

export const PLAZA = 'plaza'

export type MapView = { focus: string | null; title: string | null; hidden: string[]; isEmpty: boolean; counts: Record<Tone, number> }

type Options = {
  slots: Slots
  focus: string | null
  onSlots(slots: Slots): void
  onFocus(focus: string | null): void
  onOpen(sessionId: string): void
  onView(view: MapView): void
}

type Helper = Point & { seed: number; direction: number }

type Actor = Point & {
  being: Being
  steady: Steady
  seed: number
  direction: number
  at: Place
  goal: Point
  path: Point[]
  speed: number
  helpers: Helper[]
  bornAt: number
  partyUntil: number
  note: { text: string; until: number } | null
  leftAt: number | null
}

type Camera = Point & { zoom: number }
type Label = { element: HTMLButtonElement; content: string; x: number; y: number; size: [number, number] | null; lift: number; isSeen: boolean; isSign: boolean }
type Particle = Point & { vx: number; vy: number; life: number; color: string }
type Images = Record<'house' | 'nature' | 'floor' | 'element' | 'boat', HTMLImageElement>
type Scene = [number, () => void][]

const FLAGS = ['#38d0b0', '#c58bff', '#ff7ab0', '#ffd24a', '#6cb6ff']
const PARTY = ['#ff6b5e', '#ffd166', '#7ee0c0', '#7cc0ff', '#ff9adf']
const SEA = '#68d6ec'
const CAMP: readonly (readonly [number, number])[] = [[-30, 4], [32, 4], [-14, 21], [22, 23], [-64, 6], [-48, 24], [54, 21], [-30, 39], [8, 40], [-80, 24]]
const LABEL_HEIGHT: Partial<Record<Being['pose'], number>> = { question: 30, permission: 30, plan: 30, command: 22, edit: 19, tests: 20, check: 20, think: 27, done: 21, chat: 23, unbridged: 18, sleep: 11 }
const TOP_BAR = 52
const BOTTOM_BAR = 44
const QUIET_FRAME_MS = 32
const STILL_FRAME_MS = 400
const STROLL = 60
const HURRY = 150
const LEAVE_MS = 4500
const FADE_MS = 1200

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()

    image.onload = () => resolve(image)
    image.onerror = reject
    image.src = url
  })
}

async function loadImages(): Promise<Images> {
  const [house, nature, floor, element, boat] = await Promise.all([loadImage(houseUrl), loadImage(natureUrl), loadImage(floorUrl), loadImage(elementUrl), loadImage(boatUrl)])

  return { house, nature, floor, element, boat }
}

let loading: Promise<Images> | null = null
let lastGround: { key: string; ground: Ground } | null = null

export class IslandMap {
  private readonly host: HTMLElement
  private readonly options: Options
  private readonly canvas = document.createElement('canvas')
  private readonly layer = document.createElement('div')
  private readonly context = this.canvas.getContext('2d') as CanvasRenderingContext2D
  private readonly labels = new Map<string, Label>()
  private readonly actors = new Map<string, Actor>()
  private readonly dims = new Map<number, number>()
  private readonly observer: ResizeObserver
  private readonly isStill = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  private images: Images | null = null
  private world: World = layout([])
  private worldKey: string | null = null
  private ground: Ground | null = null
  private names = new Map<string, string>()
  private slots: Slots
  private shown: Slots = {}
  private hidden: string[] = []
  private groups: string[] = []
  private particles: Particle[] = []
  private focus: string | null
  private free: Camera | null = null
  private camera: Camera = { x: 0, y: 0, zoom: 1 }
  private size = { width: 1, height: 1 }
  private hover: Actor | null = null
  private drag: { x: number; y: number; camera: Camera; isMoved: boolean } | null = null
  private frame = 0
  private last = 0
  private time = 0
  private isVisible = true
  private isFilled = false
  private isDisposed = false
  private lastView = ''

  constructor(host: HTMLElement, options: Options) {
    this.host = host
    this.options = options
    this.slots = options.slots
    this.focus = options.focus
    this.layer.className = 'map-labels'
    host.append(this.canvas, this.layer)
    this.observer = new ResizeObserver(() => this.resize())
    this.observer.observe(host)
    this.listen()
    loading ??= loadImages()
    void loading.then(images => {
      if (!this.isDisposed) {
        this.images = images
        this.rebuild()
        this.resume()
      }
    })
  }

  dispose(): void {
    this.isDisposed = true
    cancelAnimationFrame(this.frame)
    this.observer.disconnect()
    window.removeEventListener('keydown', this.handleKey)
    this.canvas.remove()
    this.layer.remove()
  }

  setVisible(isVisible: boolean): void {
    this.isVisible = isVisible

    if (isVisible) {
      this.resume()
    } else {
      cancelAnimationFrame(this.frame)
      this.frame = 0
    }
  }

  go(focus: string | null): void {
    this.focus = focus
    this.free = null
    this.options.onFocus(focus)
    this.publish()
  }

  update(snapshot: Snapshot, now: number): void {
    const { beings, projects } = beingsOf(snapshot, now)

    this.farewell(snapshot, beings)

    const leaving = [...this.actors.values()].filter(actor => actor.leftAt !== null).map(actor => actor.being.project)
    const keys = [...new Set([...byUrgency(projects, beings), ...leaving])]

    this.names = new Map([...leaving.map(key => [key, this.names.get(key) ?? key] as const), ...projects.map(project => [project.key, project.name] as const)])
    this.shown = assignSlots(this.slots, keys, NEAR_ISLANDS, ISLAND_LIMIT)
    this.hidden = keys.filter(key => this.shown[key] === undefined).map(key => this.names.get(key) ?? key)
    this.groups = [...new Set(beings.flatMap(being => (being.group === null ? [] : [being.group])))]
    this.rememberSlots()
    this.rebuild()

    for (const being of beings.filter(candidate => this.shown[candidate.project] !== undefined)) {
      this.meet(being, now)
    }

    for (const [id, actor] of this.actors) {
      if (this.shown[actor.being.project] === undefined) {
        this.actors.delete(id)
      }
    }

    if (!this.isFilled) {
      this.settleAll()
      this.isFilled = true
    }

    if (this.focus !== null && this.focus !== PLAZA && this.shown[this.focus] === undefined) {
      this.go(null)
    }

    this.publish()
  }

  private farewell(snapshot: Snapshot, beings: readonly Being[]): void {
    const current = new Set(beings.map(being => being.id))

    for (const [id, actor] of [...this.actors]) {
      const heir = beings.find(being => being.continuedFrom === id)

      if (heir !== undefined && !this.actors.has(heir.id)) {
        this.actors.delete(id)
        this.actors.set(heir.id, actor)
      } else if (!current.has(id) && actor.leftAt === null) {
        const hasVanished = snapshot.sessions.find(session => session.id === id)?.endReason === 'process_gone'

        actor.leftAt = performance.now()
        actor.path = []
        actor.note = { text: hasVanished ? 'зникла' : 'закрита', until: Infinity }
      }
    }
  }

  private rememberSlots(): void {
    const entries = Object.entries(this.shown)

    if (entries.every(([key, slot]) => this.slots[key] === slot)) {
      return
    }

    const taken = new Set(Object.values(this.shown))

    this.slots = { ...Object.fromEntries(Object.entries(this.slots).filter(([, slot]) => !taken.has(slot))), ...this.shown }
    this.options.onSlots(this.slots)
  }

  private meet(being: Being, now: number): void {
    const known = this.actors.get(being.id)
    const steady = settle(known?.steady, being, now)
    const settled = { ...being, pose: steady.pose }

    if (known === undefined) {
      const start = this.islandOf(being.project)?.hub ?? this.world.plaza

      this.actors.set(being.id, {
        x: start.x, y: start.y, being: settled, steady, seed: Math.random() * 9, direction: 1, at: 'hub', goal: start, path: [], speed: STROLL, helpers: [],
        bornAt: this.isFilled ? performance.now() : -FADE_MS, partyUntil: 0, note: null, leftAt: null,
      })

      return
    }

    const before = known.being
    const isSame = before.id === being.id
    const hasPassed = being.testsPassed && being.testsEndedAt !== null && being.testsEndedAt !== before.testsEndedAt

    known.being = settled
    known.steady = steady

    if (known.leftAt !== null) {
      known.leftAt = null
      known.note = null
    }

    if (isSame && being.pullRequests > before.pullRequests) {
      this.celebrate(known, 'відкрив PR!')
    } else if (isSame && being.commits > before.commits) {
      this.celebrate(known, 'зробив коміт!')
    } else if (isSame && hasPassed) {
      this.celebrate(known, 'тести пройшли!')
    }
  }

  private settleAll(): void {
    for (const actor of this.actors.values()) {
      const goal = this.spotOf(actor)

      Object.assign(actor, { x: goal.x, y: goal.y, goal, at: placeOf(actor.being.pose), path: [] })
    }
  }

  private celebrate(actor: Actor, text: string): void {
    actor.partyUntil = performance.now() + 3000
    actor.note = { text, until: performance.now() + 5000 }

    for (let index = 0; index < 46 && !this.isStill; index += 1) {
      this.particles.push({ x: actor.x, y: actor.y - 12, vx: (Math.random() - 0.5) * 80, vy: -40 - Math.random() * 60, life: 1.6, color: PARTY[index % PARTY.length] as string })
    }
  }

  private rebuild(): void {
    const slots = Object.values(this.shown).sort((left, right) => left - right)
    const key = slots.join()

    if (this.images === null || key === this.worldKey) {
      return
    }

    const isFirst = this.worldKey === null
    const before = this.world.plaza.x

    this.world = layout(slots)
    this.worldKey = key

    const shift = this.world.plaza.x - before

    for (const actor of this.actors.values()) {
      const move = <T extends Point>(point: T): T => ({ ...point, x: point.x + shift })

      actor.x += shift
      actor.goal = move(actor.goal)
      actor.path = actor.path.map(move)
      actor.helpers = actor.helpers.map(move)
    }

    this.camera.x += shift
    this.free = null

    if (isFirst) {
      this.settleAll()
      this.camera = this.target()
    }

    if (lastGround?.key === key) {
      this.ground = lastGround.ground

      return
    }

    if (shift !== 0) {
      this.ground = null
    }

    void paintGround(this.world, this.images.floor, () => this.isDisposed || this.worldKey !== key).then(ground => {
      if (ground !== null) {
        lastGround = { key, ground }
        this.ground = ground
      }
    })
  }

  private islandOf(project: string): Island | undefined {
    return this.world.islands.find(island => island.index === this.shown[project])
  }

  private spotOf(actor: Actor): Point {
    const { being } = actor
    const place = placeOf(being.pose)
    const island = this.islandOf(being.project)
    const near = [...this.actors.values()].filter(other => other.leftAt === null && placeOf(other.being.pose) === place && (place === 'plaza' || other.being.project === being.project))
    const index = Math.max(0, near.indexOf(actor))
    const inRow = (size: number) => (index % size) - (Math.min(size, near.length - Math.floor(index / size) * size) - 1) / 2

    if (place === 'plaza' || island === undefined) {
      return { x: this.world.plaza.x + inRow(5) * 38, y: this.world.plaza.y + 50 + Math.floor(index / 5) * 24 }
    }

    if (place === 'hub') {
      return { x: island.hub.x + inRow(3) * 34, y: island.hub.y + 4 + Math.floor(index / 3) * 20 }
    }

    const point = island.places[place]

    if (place === 'rest') {
      const [dx, dy] = CAMP[index % CAMP.length] as readonly [number, number]

      return { x: point.x + dx, y: point.y + dy + Math.floor(index / CAMP.length) * 9 }
    }

    return { x: point.x + inRow(3) * 32 + (place === 'tests' ? -6 : 0), y: point.y + (place === 'tests' ? 8 : 18) + Math.floor(index / 3) * 18 }
  }

  private routeTo(actor: Actor, goal: Point, place: Place): Point[] {
    const island = this.islandOf(actor.being.project)

    if (island === undefined || actor.at === place) {
      return [goal]
    }

    const hub = { x: island.hub.x + (Math.random() - 0.5) * 8, y: island.hub.y + (Math.random() - 0.5) * 6 }

    return route({ ...island, hub }, actor.at, place, actor.path, goal)
  }

  private move(seconds: number): void {
    const now = performance.now()

    for (const [id, actor] of [...this.actors]) {
      if (actor.leftAt !== null) {
        if (now - actor.leftAt > LEAVE_MS) {
          this.actors.delete(id)
        }

        continue
      }

      const goal = this.spotOf(actor)

      if (Math.hypot(goal.x - actor.goal.x, goal.y - actor.goal.y) > 1) {
        const place = placeOf(actor.being.pose)

        actor.path = this.isStill ? [] : this.routeTo(actor, goal, place)
        actor.speed = actor.at !== place && (actor.at === 'plaza' || place === 'plaza') ? HURRY : STROLL
        actor.goal = goal
        actor.at = place

        if (this.isStill) {
          actor.x = goal.x
          actor.y = goal.y
        }
      }

      this.walk(actor, seconds)
      this.moveHelpers(actor, seconds)
    }

    for (const particle of this.particles) {
      particle.x += particle.vx * seconds
      particle.y += particle.vy * seconds
      particle.vy += 130 * seconds
      particle.life -= seconds
    }

    this.particles = this.particles.filter(particle => particle.life > 0)
  }

  private walk(actor: Actor, seconds: number): void {
    let left = seconds * actor.speed

    while (left > 0 && actor.path.length > 0) {
      const next = actor.path[0] as Point
      const dx = next.x - actor.x
      const dy = next.y - actor.y
      const distance = Math.hypot(dx, dy)

      if (Math.abs(dx) > 1) {
        actor.direction = Math.sign(dx)
      }

      if (distance <= left) {
        actor.x = next.x
        actor.y = next.y
        actor.path.shift()
        left -= distance
      } else {
        actor.x += (dx / distance) * left
        actor.y += (dy / distance) * left
        left = 0
      }
    }
  }

  private moveHelpers(actor: Actor, seconds: number): void {
    const count = Math.min(6, actor.being.helpers)

    while (actor.helpers.length < count) {
      actor.helpers.push({ x: actor.x, y: actor.y, seed: Math.random() * 9, direction: 1 })
    }

    actor.helpers.length = count
    actor.helpers.forEach((helper, index) => {
      const angle = this.time * 0.7 + actor.seed + (index * Math.PI * 2) / count
      const dx = actor.x + Math.cos(angle) * 17 - helper.x
      const dy = actor.y + 4 + Math.sin(angle) * 9 - helper.y
      const share = this.isStill ? 1 : Math.min(1, seconds * 4)

      helper.x += dx * share
      helper.y += dy * share
      helper.direction = Math.sign(dx) || 1
    })
  }

  private fit(): Camera {
    return this.frameAt({ x: this.world.width / 2, y: this.world.height / 2 }, this.world.inner, this.world.height - 20)
  }

  private frameAt(center: Point, width: number, height: number): Camera {
    const zoom = Math.min(this.size.width / width, (this.size.height - TOP_BAR - BOTTOM_BAR) / height)

    return { x: center.x, y: center.y - (TOP_BAR - BOTTOM_BAR) / 2 / zoom, zoom }
  }

  private target(): Camera {
    if (this.free !== null) {
      return this.free
    }

    if (this.focus === PLAZA) {
      return this.frameAt({ x: this.world.plaza.x, y: this.world.plaza.y + 6 }, 250, 160)
    }

    const island = this.focus === null ? undefined : this.islandOf(this.focus)

    return island === undefined
      ? this.fit()
      : this.frameAt(island.center, CELL_WIDTH - 10, CELL_HEIGHT - 14)
  }

  private resume(): void {
    if (this.isVisible && this.images !== null && this.frame === 0 && !this.isDisposed) {
      this.last = performance.now()
      this.frame = requestAnimationFrame(this.tick)
    }
  }

  private readonly tick = (now: number): void => {
    this.frame = requestAnimationFrame(this.tick)

    const goal = this.target()
    const isFlying = Math.abs(goal.zoom / this.camera.zoom - 1) > 0.002 || Math.hypot(goal.x - this.camera.x, goal.y - this.camera.y) * this.camera.zoom > 0.6
    const pause = this.isStill ? STILL_FRAME_MS : isFlying || this.drag !== null ? 0 : QUIET_FRAME_MS

    if (now - this.last < pause - 2) {
      return
    }

    const seconds = Math.max(0, Math.min(0.06, (now - this.last) / 1000))
    const share = this.isStill ? 1 : 1 - Math.exp(-seconds * 5)

    this.last = now
    this.time += this.isStill ? 0 : seconds
    this.camera.zoom *= (goal.zoom / this.camera.zoom) ** share
    this.camera.x += (goal.x - this.camera.x) * share
    this.camera.y += (goal.y - this.camera.y) * share
    this.move(seconds)
    this.draw()
    this.drawLabels()
  }

  private sprite(image: HTMLImageElement, [column, row, width, height]: Rect, x: number, y: number, size = 1): void {
    this.context.drawImage(image, column * 16, row * 16, width * 16, height * 16, x - width * 8 * size, y - height * 16 * size, width * 16 * size, height * 16 * size)
  }

  private box(x: number, y: number, width: number, height: number, color: string): void {
    this.context.fillStyle = color
    this.context.fillRect(x, y, width, height)
  }

  private glow(x: number, y: number, radius: number, color: string, alpha: number): void {
    const { context } = this
    const light = context.createRadialGradient(x, y, 0, x, y, radius)

    light.addColorStop(0, color)
    light.addColorStop(1, 'transparent')
    context.save()
    context.globalCompositeOperation = 'lighter'
    context.globalAlpha = alpha
    context.fillStyle = light
    context.fillRect(x - radius, y - radius, radius * 2, radius * 2)
    context.restore()
  }

  private draw(): void {
    const { context, canvas, camera, ground, images, time } = this
    const scale = camera.zoom * (window.devicePixelRatio || 1)

    context.setTransform(1, 0, 0, 1, 0, 0)
    context.fillStyle = SEA
    context.fillRect(0, 0, canvas.width, canvas.height)

    if (ground === null || images === null) {
      return
    }

    context.setTransform(scale, 0, 0, scale, canvas.width / 2 - camera.x * scale, canvas.height / 2 - camera.y * scale)
    context.imageSmoothingEnabled = false
    context.drawImage(ground.canvas, 0, 0)

    ground.ripples.forEach(({ x, y }, index) => {
      context.globalAlpha = 0.8 * Math.sin(((time * 0.4 + index * 0.37) % 1) * Math.PI)
      this.box(x, y, 7, 1, '#fff')
      this.box(x + 3, y + 2, 5, 1, '#fff')
    })
    context.globalAlpha = 1

    const scene: Scene = ground.props.map(({ x, y, rect }) => [y, () => this.sprite(images.nature, rect, x + (rect[2] > 1 ? Math.sin(time * 1.1 + x) * 0.3 : 0), y)])

    this.world.boats.forEach((boat, index) => scene.push([boat.y, () => context.drawImage(images.boat, boat.x - 40, boat.y - 16 + Math.sin(time * 1.2 + index) * 2)]))
    this.world.islands.forEach(island => this.addIsland(scene, island, images))
    this.addPlaza(scene, images)
    this.addActors(scene)
    scene.sort((left, right) => left[0] - right[0]).forEach(([, paint]) => paint())
    this.particles.forEach(particle => this.box(particle.x, particle.y, 2, 2, particle.color))
    this.world.islands.forEach(island => this.dim(island))
  }

  private crewOf(island: Island): Actor[] {
    return [...this.actors.values()].filter(actor => this.shown[actor.being.project] === island.index && actor.leftAt === null)
  }

  private addIsland(scene: Scene, island: Island, images: Images): void {
    const { places, houses, index } = island
    const { time } = this
    const crew = this.crewOf(island)
    const isBusy = (place: Place) => crew.some(actor => placeOf(actor.being.pose) === place && actor.path.length === 0)

    for (const key of ['read', 'edit', 'command'] as const) {
      const { x, y } = places[key]
      const house = houses[key]
      const isLit = isBusy(key)

      scene.push([y, () => {
        this.box(x - house[2] * 8 + 3, y - 3, house[2] * 16 - 2, 5, 'rgba(0,0,0,.2)')
        this.sprite(images.house, house, x, y)

        if (isLit) {
          this.drawSmoke(x + house[2] * 4, y - house[3] * 16 + 6, index)
          this.glow(x, y - 9, 26, '#ffb648', 0.75)
        }
      }])
      scene.push([y + 1, () => {
        if (key === 'read') {
          this.sprite(images.element, [8, 7, 2, 2], x + 47, y + 2)
        } else if (key === 'edit') {
          this.sprite(images.house, [31, 15, 2, 1], x - 42, y + 4)
          this.sprite(images.house, [29, 15, 1, 1], x + 38, y + 4)
        } else {
          this.drawScreen(x + 46, y + 3, isLit)
        }
      }])
    }

    const { tests, rest } = places

    scene.push([tests.y - 6, () => {
      this.sprite(images.house, [14, 10.7, 2, 1.3], tests.x - 34, tests.y - 6)
      this.sprite(images.house, [14, 14, 1, 2], tests.x + 4, tests.y - 8)
      this.sprite(images.house, [15, 14, 1, 2], tests.x + 32, tests.y - 6)
    }])

    if (crew.some(actor => actor.being.pose === 'failed')) {
      scene.push([tests.y - 5, () => {
        const isOn = this.isStill || Math.sin(time * 5) > 0

        this.box(tests.x + 47, tests.y - 34, 2, 32, '#4a3a34')
        this.box(tests.x + 44, tests.y - 40, 8, 7, isOn ? '#ff4a3a' : '#7a2a26')

        if (isOn) {
          this.glow(tests.x + 48, tests.y - 37, 46, '#ff3020', 0.85)
        }
      }])
    }

    scene.push([rest.y - 17, () => this.sprite(images.house, houses.rest, rest.x + 4, rest.y - 15)])
    scene.push([rest.y + 4, () => {
      this.box(rest.x - 7, rest.y + 1, 14, 3, '#6a4228')
      this.box(rest.x - 5, rest.y - 0.5, 10, 2, '#8a5a34')

      if (isBusy('rest')) {
        this.drawFire(rest.x, rest.y + 1, index)
      }
    }])
  }

  private drawSmoke(x: number, y: number, seed: number): void {
    for (let puff = 0; puff < 4; puff += 1) {
      const phase = (this.time * 0.35 + seed + puff / 4) % 1
      const size = 3 + phase * 5

      this.box(x + Math.sin(phase * 5 + puff) * 3 - size / 2, y - phase * 26, size, size, `rgba(255,255,255,${0.55 * (1 - phase)})`)
    }
  }

  private drawFire(x: number, y: number, seed: number): void {
    for (let tongue = 0; tongue < 7; tongue += 1) {
      const height = 5 + Math.abs(Math.sin(this.time * 9 + seed + tongue * 2)) * 8 - Math.abs(tongue - 3) * 1.6

      this.box(x - 5.2 + tongue * 1.5, y - height, 1.6, height, '#ff7a2c')
      this.box(x - 5.2 + tongue * 1.5, y - height * 0.55, 1.6, height * 0.55, '#ffd24a')
    }

    this.glow(x, y - 5, 44, '#ff9030', 0.36 + Math.sin(this.time * 7) * 0.08)
  }

  private drawScreen(x: number, y: number, isLit: boolean): void {
    this.box(x - 9, y - 20, 18, 15, '#3b3f4a')
    this.box(x - 7.5, y - 18.5, 15, 11, '#0f1a18')
    this.box(x - 2, y - 5, 4, 5, '#3b3f4a')

    if (!isLit) {
      this.box(x - 6, y - 17, 3, 1.2, '#3f7a60')

      return
    }

    for (let line = 0; line < 3; line += 1) {
      this.box(x - 6, y - 17 + line * 3, 3 + (Math.floor(this.time * 4 + line * 2) % 4) * 2.4, 1.2, '#7ee0a8')
    }
  }

  private addPlaza(scene: Scene, images: Images): void {
    const { x, y } = this.world.plaza

    scene.push([y - 6, () => {
      this.sprite(images.house, [22, 20, 1, 2], x - 44, y - 6)
      this.sprite(images.house, [24, 20, 1, 2], x + 44, y - 6)
      this.sprite(images.house, [29, 20, 3, 3], x, y - 8, 1.25)
      this.box(x - 22, y - 4, 44, 10, '#7a4a30')
      this.box(x - 22, y - 4, 44, 2, '#a86a42')
      this.box(x - 13, y - 25, 26, 21, '#8e1620')
      this.box(x - 11, y - 23, 22, 17, '#c4222c')
      this.box(x - 15, y - 13, 5, 10, '#a81a24')
      this.box(x + 10, y - 13, 5, 10, '#a81a24')
      drawClawd(this.context, x, y - 3, 1.15, this.time, { seed: 1, direction: 1, isWalking: false, pose: 'idle', progress: null, flag: null, isBoss: true, isTired: false })
    }])
  }

  private figureScale(): number {
    return 1 + 0.45 * Math.max(0, Math.min(1, (2.4 - this.camera.zoom) / 1.4))
  }

  private addActors(scene: Scene): void {
    const { context, time } = this
    const now = performance.now()
    const size = this.figureScale()

    for (const actor of this.actors.values()) {
      const { being, seed, direction } = actor
      const birth = Math.min(1, (now - actor.bornAt) / FADE_MS)
      const alpha = actor.leftAt === null ? birth : Math.max(0, Math.min(1, (LEAVE_MS - now + actor.leftAt) / FADE_MS))
      const figure: Figure = {
        seed,
        direction,
        isWalking: actor.path.length > 0,
        isBoss: false,
        pose: now < actor.partyUntil && toneOf(being.pose) !== 'ask' ? 'party' : being.pose,
        progress: being.progress,
        flag: being.group === null ? null : (FLAGS[this.groups.indexOf(being.group) % FLAGS.length] ?? null),
        isTired: (being.context ?? 0) >= FULL_CONTEXT,
      }

      scene.push([actor.y, () => {
        context.globalAlpha = alpha

        if (this.hover === actor) {
          context.strokeStyle = '#fff'
          context.lineWidth = 1.2
          context.beginPath()
          context.ellipse(actor.x, actor.y, 12 * size, 4.5 * size, 0, 0, 7)
          context.stroke()
        }

        drawClawd(context, actor.x, actor.y, size, time, figure)
        context.globalAlpha = 1
      }])

      for (const helper of actor.helpers) {
        const small: Figure = { ...figure, seed: helper.seed, direction: helper.direction, isWalking: true, pose: 'read', flag: null, isTired: false }

        scene.push([helper.y, () => drawClawd(context, helper.x, helper.y, size * 0.5, time, small)])
      }
    }
  }

  private dim(island: Island): void {
    const isAsleep = this.crewOf(island).every(actor => actor.being.pose === 'sleep' || actor.being.pose === 'unbridged')
    const goal = isAsleep ? 0.42 : 0
    const previous = this.dims.get(island.index) ?? goal
    const level = previous + (goal - previous) * (this.isStill ? 1 : 0.05)

    this.dims.set(island.index, level)

    if (level < 0.02) {
      return
    }

    const { context } = this
    const shade = context.createRadialGradient(0, 0, 60, 0, 0, 178)

    shade.addColorStop(0, `rgba(14,18,54,${level})`)
    shade.addColorStop(0.75, `rgba(14,18,54,${level * 0.85})`)
    shade.addColorStop(1, 'rgba(14,18,54,0)')
    context.save()
    context.translate(island.center.x, island.center.y)
    context.scale(1, 0.72)
    context.fillStyle = shade
    context.fillRect(-190, -190, 380, 380)
    context.restore()
  }

  private screen(x: number, y: number): Point {
    return { x: (x - this.camera.x) * this.camera.zoom + this.size.width / 2, y: (y - this.camera.y) * this.camera.zoom + this.size.height / 2 }
  }

  private label(key: string, at: Point, className: string, parts: readonly (readonly [string, string])[], onClick: () => void): void {
    let label = this.labels.get(key)

    if (label === undefined) {
      const element = document.createElement('button')

      element.type = 'button'
      this.layer.append(element)
      label = { element, content: '', x: at.x, y: at.y, size: null, lift: 0, isSeen: true, isSign: className === 'map-sign' }
      this.labels.set(key, label)
    }

    const content = JSON.stringify([className, parts])

    if (label.content !== content) {
      label.content = content
      label.size = null
      label.element.className = className
      label.element.replaceChildren(...parts.map(([kind, text]) => Object.assign(document.createElement('span'), { className: kind, textContent: text })))
    }

    label.element.onclick = onClick
    label.isSeen = true
    label.x = at.x
    label.y = at.y
  }

  private drawLabels(): void {
    this.labels.forEach(label => {
      label.isSeen = false
    })

    if (this.ground !== null) {
      const isNear = this.camera.zoom > this.fit().zoom * 1.6

      if (!isNear) {
        this.labelIslands()
      }

      this.labelActors(isNear)
    }

    this.arrange()
  }

  private labelIslands(): void {
    for (const [key, slot] of Object.entries(this.shown)) {
      const island = this.world.islands.find(candidate => candidate.index === slot)

      if (island === undefined) {
        continue
      }

      const crew = this.crewOf(island)
      const pills = (['work', 'ask', 'fail', 'calm'] as const).flatMap(tone => {
        const count = crew.filter(actor => toneOf(actor.being.pose) === tone).length

        return count === 0 ? [] : [[`map-pill tone-${tone}`, String(count)] as const]
      })
      const unread = crew.some(actor => actor.being.hasUnread) ? [['unread-dot', ''] as const] : []

      this.label(`sign ${key}`, this.screen(island.center.x, island.center.y - CELL_HEIGHT / 2 + 12), 'map-sign', [['map-name', this.names.get(key) ?? key], ...pills, ...unread], () => this.go(key))
    }
  }

  private labelActors(isNear: boolean): void {
    const now = performance.now()

    for (const [id, actor] of this.actors) {
      const { being, note } = actor
      const isInside = this.focus === being.project || (this.focus === PLAZA && placeOf(being.pose) === 'plaza')
      const news = note !== null && now < note.until ? note.text : null

      if (!(isNear && isInside) && this.hover !== actor && news === null) {
        continue
      }

      const height = (actor.path.length > 0 ? 15 : (LABEL_HEIGHT[being.pose] ?? 15)) * this.figureScale()
      const unread = being.hasUnread ? [['unread-dot', ''] as const] : []
      const context = being.context !== null && being.context >= FULL_CONTEXT ? [['map-context', `контекст ${Math.round(being.context)}%`] as const] : []

      this.label(id, this.screen(actor.x, actor.y - height), `map-label tone-${toneOf(being.pose)} pose-${being.pose}`, [['map-name', being.name], ...unread, ['map-text', news ?? being.text], ...context], () => this.open(actor))
    }
  }

  private arrange(): void {
    const placed: { x: number; y: number; width: number; height: number }[] = []

    for (const [key, label] of [...this.labels]) {
      if (!label.isSeen) {
        label.element.remove()
        this.labels.delete(key)
      }
    }

    for (const label of [...this.labels.values()].sort((left, right) => right.y - left.y)) {
      label.size ??= [label.element.offsetWidth, label.element.offsetHeight]

      const [width, height] = label.size
      const x = Math.max(width / 2 + 4, Math.min(this.size.width - width / 2 - 4, label.x))
      let y = label.y

      if (!label.isSign) {
        for (let attempt = 0; attempt < 8; attempt += 1) {
          const hit = placed.find(other => Math.abs(other.x - x) < (other.width + width) / 2 + 3 && y > other.y - other.height - 3 && y - height < other.y + 3)

          if (hit === undefined) {
            break
          }

          y = hit.y - hit.height - 4
        }

        placed.push({ x, y, width, height })
      }

      label.lift += (y - label.y - label.lift) * (this.isStill ? 1 : 0.25)
      label.element.style.transform = `translate(${x.toFixed(1)}px,${(label.y + label.lift).toFixed(1)}px) translate(-50%,-100%)`
    }
  }

  private open(actor: Actor): void {
    if (actor.being.sessionId !== null) {
      this.options.onOpen(actor.being.sessionId)
    }
  }

  private publish(): void {
    const counts: Record<Tone, number> = { work: 0, ask: 0, fail: 0, calm: 0 }

    for (const actor of this.actors.values()) {
      if (actor.leftAt === null) {
        counts[toneOf(actor.being.pose)] += 1
      }
    }

    const title = this.focus === null ? null : this.focus === PLAZA ? 'Питають тебе' : (this.names.get(this.focus) ?? null)
    const view: MapView = { focus: this.focus, title, hidden: this.hidden, isEmpty: this.isFilled && this.names.size === 0, counts }
    const text = JSON.stringify(view)

    if (text !== this.lastView) {
      this.lastView = text
      this.options.onView(view)
    }
  }

  private resize(): void {
    const ratio = window.devicePixelRatio || 1
    const isFirst = this.size.width <= 1

    this.size = { width: Math.max(1, this.host.clientWidth), height: Math.max(1, this.host.clientHeight) }
    this.canvas.width = this.size.width * ratio
    this.canvas.height = this.size.height * ratio

    if (isFirst) {
      this.camera = { ...this.target() }
    }

    this.draw()
  }

  private pointOf(event: MouseEvent): Point {
    const bounds = this.canvas.getBoundingClientRect()

    return { x: (event.clientX - bounds.x - this.size.width / 2) / this.camera.zoom + this.camera.x, y: (event.clientY - bounds.y - this.size.height / 2) / this.camera.zoom + this.camera.y }
  }

  private actorAt(point: Point): Actor | null {
    const reach = Math.max(11, 16 / this.camera.zoom)
    const distance = (actor: Actor) => Math.hypot(actor.x - point.x, actor.y - 7 - point.y)
    const [nearest] = [...this.actors.values()].filter(actor => actor.leftAt === null && distance(actor) < reach).sort((left, right) => distance(left) - distance(right))

    return nearest ?? null
  }

  private areaAt(point: Point): string | null {
    if (Math.hypot(point.x - this.world.plaza.x, point.y - this.world.plaza.y) < 95) {
      return PLAZA
    }

    const island = this.world.islands.find(({ center }) => Math.abs(point.x - center.x) < CELL_WIDTH / 2 && Math.abs(point.y - center.y) < CELL_HEIGHT / 2)

    return island === undefined ? null : (Object.keys(this.shown).find(key => this.shown[key] === island.index) ?? null)
  }

  private listen(): void {
    const { canvas } = this

    canvas.addEventListener('pointerdown', event => {
      this.drag = { x: event.clientX, y: event.clientY, camera: { ...this.camera }, isMoved: false }
      canvas.setPointerCapture(event.pointerId)
    })
    canvas.addEventListener('pointermove', event => this.handleMove(event))
    canvas.addEventListener('pointercancel', () => {
      this.drag = null
    })
    canvas.addEventListener('pointerleave', () => {
      this.hover = null
    })
    canvas.addEventListener('pointerup', event => {
      const isMoved = this.drag?.isMoved === true

      this.drag = null

      if (!isMoved) {
        this.handleClick(this.pointOf(event))
      }
    })
    canvas.addEventListener('wheel', event => this.handleWheel(event), { passive: false })
    window.addEventListener('keydown', this.handleKey)
  }

  private handleMove(event: PointerEvent): void {
    if (this.drag === null) {
      const point = this.pointOf(event)

      this.hover = this.actorAt(point)
      this.canvas.style.cursor = this.hover !== null || (this.focus === null && this.areaAt(point) !== null) ? 'pointer' : 'grab'

      return
    }

    const dx = event.clientX - this.drag.x
    const dy = event.clientY - this.drag.y

    this.drag.isMoved ||= Math.hypot(dx, dy) > 5

    if (this.drag.isMoved) {
      this.free = { x: this.drag.camera.x - dx / this.camera.zoom, y: this.drag.camera.y - dy / this.camera.zoom, zoom: this.camera.zoom }
      this.camera = { ...this.free }
    }
  }

  private handleClick(point: Point): void {
    const area = this.areaAt(point)
    const actor = this.actorAt(point)

    if (actor !== null && this.focus !== null) {
      this.open(actor)
    } else if (area !== null && area !== this.focus) {
      this.go(area)
    }
  }

  private handleWheel(event: WheelEvent): void {
    event.preventDefault()

    const point = this.pointOf(event)
    const whole = this.fit().zoom
    const zoom = Math.max(whole * 0.9, Math.min(8, this.camera.zoom * Math.exp(-event.deltaY * 0.0022)))
    const share = this.camera.zoom / zoom
    const free = { x: point.x - (point.x - this.camera.x) * share, y: point.y - (point.y - this.camera.y) * share, zoom }
    const area = zoom < whole * 1.4 ? null : this.areaAt(free)

    this.camera = { ...free }

    if (area !== this.focus) {
      this.go(area)
    }

    this.free = zoom <= whole * 1.02 ? null : free
  }

  private readonly handleKey = (event: KeyboardEvent): void => {
    const isElsewhere = event.target instanceof HTMLElement && event.target !== document.body && this.host.parentElement?.contains(event.target) !== true

    if (isElsewhere || event.metaKey || event.ctrlKey || event.altKey) {
      return
    }

    if (event.key === 'Escape' && this.focus !== null) {
      event.preventDefault()
      this.go(null)
    }

    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      const islands = Object.entries(this.shown).sort((left, right) => left[1] - right[1]).map(([key]) => key)
      const stops = [null, ...islands, PLAZA]
      const step = event.key === 'ArrowRight' ? 1 : -1

      event.preventDefault()
      this.go(stops[(stops.indexOf(this.focus) + step + stops.length) % stops.length] ?? null)
    }
  }
}
