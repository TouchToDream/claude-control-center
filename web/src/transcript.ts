import type { Row } from './model.ts'

export type ToolItem = { kind: 'tool'; row: Row; result: Row | null; isRunning: boolean }
export type GroupItem = { kind: 'group'; tools: ToolItem[] }
export type TranscriptItem = { kind: 'row'; row: Row } | ToolItem | GroupItem

export type DiffPiece = { sign: '+' | '-' | ' '; text: string }

export type ToolDetail = {
  command?: string
  description?: string
  before?: string
  after?: string
}

const GROUP_FROM = 2
const EDITS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])
const NEVER_GROUPED = new Set([...EDITS, 'Agent', 'Task', 'AskUserQuestion', 'ExitPlanMode'])
const LEADING_CD = /^\s*cd\s+(?:"[^"]*"|'[^']*'|[^\s;&|]+)\s*(?:&&|;|\n)\s*/
const ESCAPES = /\u001b\[[0-9;?]*[ -/]*[@-~]/g
const CWD_NOTE = /\n?(?:Shell cwd was reset to|Session cwd remains) [^\n]*\s*$/
const NO_OUTPUT = /^\(Bash completed with no output\)\s*$/
const DIFF_CELLS_LIMIT = 400_000

export function isPanelShell(row: Row): boolean {
  return row.toolUseId?.startsWith('shell-') === true
}

function isGrouped(item: TranscriptItem): item is ToolItem {
  return (
    item.kind === 'tool' &&
    !item.isRunning &&
    item.result?.isError !== true &&
    !NEVER_GROUPED.has(item.row.tool ?? '') &&
    !isPanelShell(item.row)
  )
}

export function buildTranscript(rows: readonly Row[], isBusy: boolean): TranscriptItem[] {
  const calls = new Set(rows.flatMap(row => (row.kind === 'tool' && row.toolUseId !== null ? [row.toolUseId] : [])))
  const results = new Map(rows.flatMap(row => (row.kind === 'result' && row.toolUseId !== null ? [[row.toolUseId, row] as const] : [])))
  const lastText = rows.findLastIndex(row => row.kind !== 'tool' && row.kind !== 'result')
  const items = rows.flatMap((row, index): TranscriptItem[] => {
    if (row.kind === 'tool') {
      const result = row.toolUseId === null ? null : (results.get(row.toolUseId) ?? null)

      return [{ kind: 'tool', row, result, isRunning: isBusy && result === null && index > lastText }]
    }

    const isShownWithCall = row.kind === 'result' && row.toolUseId !== null && calls.has(row.toolUseId)

    return isShownWithCall ? [] : [{ kind: 'row', row }]
  })
  const grouped: TranscriptItem[] = []

  for (let index = 0; index < items.length; ) {
    let end = index

    while (end < items.length && isGrouped(items[end] as TranscriptItem)) {
      end += 1
    }

    if (end - index >= GROUP_FROM) {
      grouped.push({ kind: 'group', tools: items.slice(index, end) as ToolItem[] })
      index = end
    } else {
      grouped.push(items[index] as TranscriptItem)
      index += 1
    }
  }

  return grouped
}

export function withoutCd(command: string): string {
  const rest = command.replace(LEADING_CD, '')

  return rest.trim() === '' ? command : rest
}

export function firstLine(text: string): string {
  return text.split('\n').find(line => line.trim() !== '')?.trim() ?? ''
}

export function errorLine(text: string): string {
  return firstLine(text.replace(/^Exit code \d+\n/, ''))
}

export function durationLabel(ms: number): string {
  const seconds = Math.round(ms / 1000)

  if (seconds < 1) {
    return ''
  }

  return seconds < 60 ? `${seconds} с` : `${Math.floor(seconds / 60)} хв ${seconds % 60} с`
}

export function groupDuration(tools: readonly ToolItem[]): number {
  return tools.reduce((sum, item) => sum + (item.result === null ? 0 : item.result.ts - item.row.ts), 0)
}

export function parseDetail(detail: string | null | undefined): ToolDetail {
  try {
    return detail == null ? {} : (JSON.parse(detail) as ToolDetail)
  } catch {
    return {}
  }
}

export function cleanOutput(text: string): string {
  return text.replace(ESCAPES, '').replace(CWD_NOTE, '').replace(NO_OUTPUT, '').replace(/\s+$/, '')
}

export function shortPath(text: string, cwd: string): string {
  return cwd !== '' && text.startsWith(`${cwd}/`) ? text.slice(cwd.length + 1) : text
}

export function preview(text: string, limit: number): { text: string; hidden: number } {
  const lines = text.split('\n')

  return lines.length <= limit + 1
    ? { text, hidden: 0 }
    : { text: lines.slice(0, limit).join('\n'), hidden: lines.length - limit }
}

export function diffLines(before: string, after: string): DiffPiece[] {
  const left = before === '' ? [] : before.split('\n')
  const right = after === '' ? [] : after.split('\n')

  if (left.length * right.length > DIFF_CELLS_LIMIT) {
    return [...left.map(text => ({ sign: '-' as const, text })), ...right.map(text => ({ sign: '+' as const, text }))]
  }

  const width = right.length + 1
  const lengths = new Uint32Array((left.length + 1) * width)

  for (let row = left.length - 1; row >= 0; row -= 1) {
    for (let column = right.length - 1; column >= 0; column -= 1) {
      lengths[row * width + column] =
        left[row] === right[column]
          ? (lengths[(row + 1) * width + column + 1] as number) + 1
          : Math.max(lengths[(row + 1) * width + column] as number, lengths[row * width + column + 1] as number)
    }
  }

  const pieces: DiffPiece[] = []
  let row = 0
  let column = 0

  while (row < left.length || column < right.length) {
    if (row < left.length && column < right.length && left[row] === right[column]) {
      pieces.push({ sign: ' ', text: left[row] as string })
      row += 1
      column += 1
    } else if (
      row < left.length &&
      (column >= right.length || (lengths[(row + 1) * width + column] as number) >= (lengths[row * width + column + 1] as number))
    ) {
      pieces.push({ sign: '-', text: left[row] as string })
      row += 1
    } else {
      pieces.push({ sign: '+', text: right[column] as string })
      column += 1
    }
  }

  return pieces
}

function plural(count: number, one: string, few: string, many: string): string {
  const tens = count % 100
  const units = count % 10

  if (units === 1 && tens !== 11) {
    return `${count} ${one}`
  }

  return units >= 2 && units <= 4 && (tens < 12 || tens > 14) ? `${count} ${few}` : `${count} ${many}`
}

export const linesLabel = (count: number) => plural(count, 'рядок', 'рядки', 'рядків')

export function groupLabel(tools: readonly ToolItem[]): string {
  const count = (names: readonly string[]) => tools.filter(item => names.includes(item.row.tool ?? '')).length
  const commands = count(['Bash'])
  const reads = count(['Read'])
  const searches = count(['Grep', 'Glob', 'WebSearch', 'WebFetch', 'ToolSearch'])
  const others = tools.length - commands - reads - searches

  return [
    commands > 0 ? plural(commands, 'команда', 'команди', 'команд') : null,
    reads > 0 ? `читання: ${reads}` : null,
    searches > 0 ? `пошук: ${searches}` : null,
    others > 0 ? `інше: ${others}` : null,
  ]
    .filter(part => part !== null)
    .join(' · ')
}
