import type { Pose } from './beings.ts'

export type Figure = {
  seed: number
  direction: number
  isWalking: boolean
  pose: Pose | 'idle' | 'party'
  progress: number | null
  flag: string | null
  isBoss: boolean
  isTired: boolean
}

const INK = '#1d1512'
const SKIN = { body: '#e8743b', dark: '#b9502a', light: '#ff965c' }
const PALE = { body: '#8d95a1', dark: '#666e7a', light: '#a9b1bc' }

export function drawClawd(context: CanvasRenderingContext2D, x: number, y: number, size: number, time: number, figure: Figure): void {
  const { seed, isWalking, progress } = figure
  const pose = isWalking ? 'idle' : figure.pose
  const skin = figure.pose === 'unbridged' ? PALE : SKIN
  const put = (dx: number, dy: number, width: number, height: number, color: string) => {
    context.fillStyle = color
    context.fillRect(x + dx * size, y + dy * size, width * size + 0.02, height * size + 0.02)
  }
  const fade = (alpha: number, paint: () => void) => {
    const before = context.globalAlpha

    context.globalAlpha = before * Math.max(0, alpha)
    paint()
    context.globalAlpha = before
  }

  context.fillStyle = 'rgba(0,0,0,.24)'
  context.beginPath()
  context.ellipse(x, y, 8 * size, 2.4 * size, 0, 0, 7)
  context.fill()

  if (pose === 'sleep') {
    const breath = Math.sin(time * 1.8 + seed) * 0.5

    put(-7, -6 - breath, 14, 6 + breath, skin.body)
    put(-7, -6 - breath, 14, 1, skin.light)
    put(-8.5, -2, 1.5, 2, skin.body)
    put(7, -2, 1.5, 2, skin.body)
    put(-4, -3, 2, 0.8, INK)
    put(2, -3, 2, 0.8, INK)

    for (let index = 0; index < 2; index += 1) {
      const phase = (time * 0.45 + index * 0.5 + seed) % 1
      const left = 6 + phase * 5
      const top = -9 - phase * 10

      fade(1 - phase, () => {
        put(left, top, 3, 0.8, '#fff')
        put(left + 1, top + 0.8, 1, 1, '#fff')
        put(left, top + 1.8, 3, 0.8, '#fff')
      })
    }

    return
  }

  const step = Math.floor(time * 9 + seed) % 2
  const beat = Math.floor(time * 12 + seed) % 2
  const base = -3 - (isWalking ? step * 0.7 : Math.sin(time * 3 + seed) * 0.35)
  const isAsking = pose === 'question' || pose === 'permission' || pose === 'plan'

  for (let leg = 0; leg < 4; leg += 1) {
    put([-5.5, -2.8, 1.3, 4][leg] as number, -3, 1.6, 3 - (isWalking && leg % 2 === step ? 1.2 : 0), skin.dark)
  }

  put(-7, base - 8, 14, 8.4, skin.body)
  put(-7, base - 8, 14, 1, skin.light)
  put(-7, base - 0.6, 14, 1, skin.dark)

  let left = base - 4.5
  let right = base - 4.5

  if (isAsking) {
    right = base - 10 - Math.abs(Math.sin(time * 7)) * 1.5
  } else if (pose === 'command' || pose === 'edit') {
    left += beat
    right += 1 - beat
  } else if (pose === 'party') {
    left = right = base - 9 - Math.abs(Math.sin(time * 9)) * 2
  } else if (pose === 'unbridged' || pose === 'broken') {
    left = right = base - 2.6
  }

  put(-9, left, 2, 2.6, skin.body)
  put(7, right, 2, 2.6, skin.body)

  if (pose === 'failed' || pose === 'broken') {
    for (const eye of [-4.2, 2.2]) {
      put(eye, base - 6, 0.9, 0.9, INK)
      put(eye + 1.4, base - 6, 0.9, 0.9, INK)
      put(eye + 0.7, base - 5.2, 0.9, 0.9, INK)
      put(eye, base - 4.4, 0.9, 0.9, INK)
      put(eye + 1.4, base - 4.4, 0.9, 0.9, INK)
    }
  } else {
    const isBlinking = (time + seed * 3) % 4 < 0.12 || pose === 'unbridged'
    const look = isWalking ? figure.direction * 1.2 : 0

    put(-4 + look, base - (isBlinking ? 4.4 : 6), 1.5, isBlinking ? 0.7 : 2.6, INK)
    put(2.5 + look, base - (isBlinking ? 4.4 : 6), 1.5, isBlinking ? 0.7 : 2.6, INK)
  }

  if (figure.isBoss) {
    put(-7, base - 2.2, 14, 2.6, '#23232b')
    put(-2, base - 2.4, 1.6, 1.4, '#fff')
    put(0.6, base - 2.4, 1.6, 1.4, '#fff')
    put(-0.5, base - 2, 1.2, 2.4, '#e0303a')
  }

  if (figure.flag !== null) {
    put(-6.6, base - 14, 0.8, 6, '#6a4a30')
    put(-5.8, base - 14, 5, 1.6, figure.flag)
    put(-5.8, base - 12.4, 4 + (Math.floor(time * 5) % 2), 1.4, figure.flag)
  }

  if (figure.isTired) {
    const drop = (time * 0.8 + seed) % 1

    fade(1 - drop, () => put(-9.5, base - 8 + drop * 5, 1.4, 2.2, '#9be0ff'))
  }

  const bar = (color: string) => {
    if (progress !== null) {
      put(-8, base - 13, 16, 2, '#000a')
      put(-7.6, base - 12.6, 15.2 * progress, 1.2, color)
    }
  }
  const bubble = () => {
    const jump = isAsking ? Math.abs(Math.sin(time * 5)) * 1.6 : 0
    const top = base - 23 - jump

    put(-5, top, 10, 10, '#fff')
    put(-6, top + 1, 12, 8, '#fff')
    put(-1, top + 10, 2, 1.6, '#fff')

    return top
  }

  if (pose === 'edit') {
    put(-7.5, base - 10, 15, 2.2, '#f6b62c')
    put(-5, base - 12.4, 10, 2.6, '#ffc94a')
    put(-1, base - 13, 2, 3, '#e09a18')

    if (Math.sin(time * 9 + seed) > 0) {
      put(9, base - 5, 5, 1.1, '#8a5a34')
      put(13, base - 7, 2.6, 4.4, '#aeb7c2')
      put(15.5, base - 1.6, 1, 1, '#fff2a0')
      put(17, base - 4, 0.9, 0.9, '#ffd24a')
    } else {
      put(9, base - 11, 1.1, 6, '#8a5a34')
      put(7.4, base - 13, 4.6, 2.6, '#aeb7c2')
    }
  }

  if (pose === 'read') {
    const flip = (time * 0.6 + seed) % 1

    for (const side of [-6.4, 0.2]) {
      put(side, base - 2.4, 6.2, 5, '#3f6fd0')
      put(side + 0.6, base - 2, 5, 3.8, '#fbf5e4')
      put(side + 1.4, base - 1.2, 3.2, 0.5, '#9a9382')
      put(side + 1.4, base + 0.2, 3.2, 0.5, '#9a9382')
    }

    if (flip < 0.18) {
      put(-1.5 + (0.09 - flip) * 30, base - 3.4, 1.6, 4.6, '#fff')
    }
  }

  if (pose === 'command') {
    const top = base - 15 + Math.sin(time * 2 + seed)

    put(-6.5, base - 0.4, 13, 3, '#58616e')

    for (let key = 0; key < 6; key += 1) {
      put(-5.6 + key * 2, base + 0.5, 1.2, 0.9, (key + beat * 3) % 4 === 0 ? '#cfe8ff' : '#8c96a4')
    }

    put(-7.5, top, 15, 10, '#12151c')
    put(-7.5, top, 15, 1.6, '#3a4150')
    put(-6.6, top + 0.4, 0.9, 0.8, '#ff6b5e')
    put(-5, top + 0.4, 0.9, 0.8, '#ffc94a')

    for (let line = 0; line < 3; line += 1) {
      put(-6.2, top + 3 + line * 2, 2 + ((Math.floor(time * 4) + line * 3 + Math.floor(seed)) % 5) * 2, 1, line === 2 ? '#7ee0c0' : '#4d8f7a')
    }
  }

  if (pose === 'think') {
    put(7, base - 9.5, 1.4, 1.4, '#fff')
    put(9, base - 12, 2, 2, '#fff')
    put(4, base - 21, 15, 8, '#fff')
    put(5, base - 22, 13, 10, '#fff')

    for (let dot = 0; dot < 3; dot += 1) {
      put(7 + dot * 3.6, base - 17.6 - (Math.floor(time * 4 + seed) % 3 === dot ? 1.2 : 0), 1.9, 1.9, '#58616e')
    }
  }

  if (pose === 'tests') {
    if (Math.sin(time * 8 + seed) > 0) {
      put(9, base - 4, 8, 1.4, '#e4ecf4')
      put(8, base - 5, 1.2, 3.4, '#a06a34')
    } else {
      put(8.6, base - 13, 1.4, 8, '#e4ecf4')
      put(7.6, base - 5.6, 3.4, 1.2, '#a06a34')
    }

    put(-7, base - 7.6, 14, 1.3, '#7a4fd0')
    put(-10, base - 7.4 + beat * 0.6, 3, 1.1, '#7a4fd0')
    bar('#b98cff')
  }

  if (pose === 'check') {
    const sweep = Math.sin(time * 2.4 + seed) * 3

    put(8 + sweep, base - 9, 6, 1.2, '#5b6472')
    put(8 + sweep, base - 4.2, 6, 1.2, '#5b6472')
    put(7 + sweep, base - 8, 1.2, 4, '#5b6472')
    put(13.8 + sweep, base - 8, 1.2, 4, '#5b6472')
    put(8.2 + sweep, base - 7.8, 5.6, 3.6, '#bfeaffaa')
    put(10.4 + sweep, base - 3, 1.4, 4, '#8a5a34')
    bar('#7cc0ff')
  }

  if (pose === 'done') {
    const steam = (time * 0.7 + seed) % 1

    put(5, base - 2.6, 3.6, 3.6, '#fff')
    put(8.6, base - 2, 1.2, 2, '#fff')
    put(5.5, base - 2.4, 2.6, 0.8, '#6a4228')
    fade(0.6 * (1 - steam), () => put(6 + Math.sin(steam * 6), base - 4 - steam * 5, 1.2, 1.2, '#fff'))
    put(-4, base - 15, 8, 6, '#3fae62')
    put(-3, base - 16, 6, 8, '#3fae62')
    put(-2.2, base - 12.2, 1.2, 1.2, '#fff')
    put(-1.1, base - 11.1, 1.2, 1.2, '#fff')
    put(0, base - 12.2, 1.2, 1.2, '#fff')
    put(1.1, base - 13.3, 1.2, 1.2, '#fff')
  }

  if (pose === 'chat') {
    put(-6, base - 17, 13, 6.4, '#e9e2ff')
    put(-5, base - 18, 11, 8.4, '#e9e2ff')
    put(-3, base - 10, 2, 1.4, '#e9e2ff')
    put(-3.6, base - 15.6, 8, 1, '#8a6fe0')
    put(-3.6, base - 13.4, 5, 1, '#8a6fe0')
  }

  if (pose === 'failed' || pose === 'broken') {
    for (let puff = 0; puff < 3; puff += 1) {
      const phase = (time * 0.6 + puff / 3 + seed) % 1
      const width = 2 + phase * 3

      fade(0.7 * (1 - phase), () => put(-width / 2 + Math.sin(puff * 4 + phase * 4) * 2, base - 9 - phase * 12, width, width, puff === 0 ? '#ff6b5e' : '#4a4650'))
    }
  }

  if (pose === 'broken' && Math.sin(time * 11 + seed) > 0.4) {
    put(-9, base - 9, 1.2, 2.6, '#ffe27a')
    put(-10, base - 7, 2.4, 1, '#ffe27a')
    put(8.4, base - 7, 1.2, 2.6, '#ffe27a')
  }

  if (pose === 'question') {
    const top = bubble()

    put(-2, top + 1.4, 4, 1.4, '#e8552b')
    put(1, top + 2.4, 1.5, 2.2, '#e8552b')
    put(-0.6, top + 4.2, 1.8, 1.6, '#e8552b')
    put(-0.6, top + 7, 1.8, 1.6, '#e8552b')
  }

  if (pose === 'permission') {
    const top = bubble()

    put(-2, top + 1.2, 4, 1, '#58616e')
    put(-2.6, top + 1.8, 1, 2.6, '#58616e')
    put(1.6, top + 1.8, 1, 2.6, '#58616e')
    put(-3.4, top + 4.2, 6.8, 4.4, '#f0a51e')
    put(-0.5, top + 5.4, 1, 1.8, INK)
  }

  if (pose === 'plan') {
    const top = bubble()

    put(-3.4, top + 1.2, 6.8, 7.6, '#f2dfb0')
    put(-2.4, top + 2.6, 4.8, 0.8, '#8a6a3a')
    put(-2.4, top + 4.4, 4.8, 0.8, '#8a6a3a')
    put(-2.4, top + 6.2, 3, 0.8, '#8a6a3a')
  }

  if (pose === 'unbridged') {
    put(-0.5, base - 12, 1, 4, '#666e7a')
    put(-1.5, base - 13.4, 3, 1.6, Math.sin(time * 3 + seed) > 0 ? '#ff6b5e' : '#666e7a')
  }
}
