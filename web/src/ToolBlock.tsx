import { memo, useEffect, useMemo, useState } from 'react'
import { Icon } from './Icon.tsx'
import {
  cleanOutput,
  diffLines,
  durationLabel,
  errorLine,
  firstLine,
  groupDuration,
  groupLabel,
  isPanelShell,
  linesLabel,
  parseDetail,
  preview,
  shortPath,
  withoutCd,
} from './transcript.ts'
import type { GroupItem, ToolItem } from './transcript.ts'

const OUTPUT_LINES = 12
const DIFF_LINES = 14
const COMMAND_LINES = 3

function MoreButton({ hidden, isOpen, onToggle }: { hidden: number; isOpen: boolean; onToggle: () => void }) {
  return (
    <button type="button" className="ghost tool-more" onClick={onToggle}>
      {isOpen ? 'Згорнути' : `… ще ${linesLabel(hidden)}`}
    </button>
  )
}

export function DiffPreview({ before, after }: { before: string; after: string }) {
  const [isOpen, setIsOpen] = useState(false)
  const pieces = useMemo(() => diffLines(before, after), [before, after])
  const isLong = pieces.length > DIFF_LINES + 1
  const visible = isLong && !isOpen ? pieces.slice(0, DIFF_LINES) : pieces

  return (
    <div className="tool-diff mono">
      <div className="tool-diff-lines">
        {visible.map((piece, index) => (
          <div key={index} className={`tool-diff-line ${piece.sign === '+' ? 'added' : piece.sign === '-' ? 'removed' : ''}`}>
            <span className="tool-diff-sign">{piece.sign === '-' ? '−' : piece.sign}</span>
            <span>{piece.text}</span>
          </div>
        ))}
      </div>
      {isLong && <MoreButton hidden={pieces.length - DIFF_LINES} isOpen={isOpen} onToggle={() => setIsOpen(value => !value)} />}
    </div>
  )
}

function Output({ text, isError }: { text: string; isError: boolean }) {
  const [isOpen, setIsOpen] = useState(false)
  const short = preview(text, OUTPUT_LINES)

  return (
    <div className={`tool-output mono ${isError ? 'failed' : ''}`}>
      <pre>{isOpen ? text : short.text}</pre>
      {short.hidden > 0 && <MoreButton hidden={short.hidden} isOpen={isOpen} onToggle={() => setIsOpen(value => !value)} />}
    </div>
  )
}

function Command({ text }: { text: string }) {
  const [isOpen, setIsOpen] = useState(false)
  const short = preview(text, COMMAND_LINES)

  return (
    <div className="tool-command mono">
      <pre>{isOpen ? text : short.text}</pre>
      {short.hidden > 0 && <MoreButton hidden={short.hidden} isOpen={isOpen} onToggle={() => setIsOpen(value => !value)} />}
    </div>
  )
}

function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)

    return () => window.clearInterval(timer)
  }, [])

  return <span className="tool-meta">{durationLabel(now - since)}</span>
}

type ToolProps = { item: ToolItem; cwd: string; isAsking: boolean }

function OpenTool({ item, cwd, isAsking }: ToolProps) {
  const { row, result } = item
  const detail = parseDetail(row.detail)
  const isShell = row.tool === 'Bash'
  const isError = result?.isError === true
  const output = result === null ? '' : cleanOutput(result.text)
  const isShownInAsk = isAsking && result === null

  return (
    <div className={`tool ${item.isRunning ? 'running' : isError ? 'failed' : 'done'}`}>
      <div className="tool-head">
        <span className={`tool-dot ${item.isRunning ? 'pulse' : ''}`} aria-hidden="true" />
        <span className="tool-name">{row.tool}</span>
        <span className={isShell ? 'tool-note' : 'tool-target mono'}>
          {isShell ? (detail.description ?? '') : row.text === row.tool ? '' : shortPath(row.text, cwd)}
        </span>
        {item.isRunning && <Elapsed since={row.ts} />}
      </div>
      {isShell && !isShownInAsk && <Command text={withoutCd(detail.command ?? row.text)} />}
      {detail.after !== undefined && !isShownInAsk && <DiffPreview before={detail.before ?? ''} after={detail.after} />}
      {output !== '' && <Output text={output} isError={isError} />}
    </div>
  )
}

function ToolLine({ item, cwd }: { item: ToolItem; cwd: string }) {
  const [isOpen, setIsOpen] = useState(false)
  const { row, result } = item
  const detail = useMemo(() => parseDetail(row.detail), [row.detail])
  const output = useMemo(() => (result === null ? '' : cleanOutput(result.text)), [result])
  const counts = useMemo(
    () => (detail.after === undefined ? null : diffLines(detail.before ?? '', detail.after)),
    [detail],
  )
  const isShell = row.tool === 'Bash'
  const isError = result?.isError === true
  const command = detail.command ?? row.text
  const label = isShell
    ? (detail.description ?? firstLine(withoutCd(command)))
    : row.text === row.tool ? '' : firstLine(shortPath(row.text, cwd))
  const isLabelCode = !isShell || detail.description === undefined

  return (
    <div className={`tool-line ${isError ? 'failed' : ''}`}>
      <button type="button" className="ghost tool-line-head" aria-expanded={isOpen} onClick={() => setIsOpen(value => !value)}>
        <span className="tool-mark" aria-label={isError ? 'Помилка' : undefined}>
          {isError ? '✕' : result === null ? '·' : '✓'}
        </span>
        {!isShell && <span className="tool-name">{row.tool}</span>}
        <span className={`tool-line-label ellipsis ${isLabelCode ? 'mono' : ''}`}>{label}</span>
        {isError && <span className="tool-line-error ellipsis mono">{errorLine(output)}</span>}
        {counts !== null && !isError && (
          <span className="tool-meta mono">
            <span className="text-added">+{counts.filter(piece => piece.sign === '+').length}</span>{' '}
            <span className="text-fail">−{counts.filter(piece => piece.sign === '-').length}</span>
          </span>
        )}
        {counts === null && !isError && output !== '' && (
          <span className="tool-meta">{linesLabel(output.split('\n').length)}</span>
        )}
      </button>
      {isOpen && (
        <div className="tool-line-body">
          {isShell && <Command text={command} />}
          {detail.after !== undefined && <DiffPreview before={detail.before ?? ''} after={detail.after} />}
          {output !== '' && (counts === null || isError) && <Output text={output} isError={isError} />}
        </div>
      )}
    </div>
  )
}

export const ToolBlock = memo(
  function ToolBlock({ item, cwd, isAsking }: ToolProps) {
    return item.isRunning || isPanelShell(item.row) ? (
      <OpenTool item={item} cwd={cwd} isAsking={isAsking} />
    ) : (
      <ToolLine item={item} cwd={cwd} />
    )
  },
  (left, right) =>
    left.item.row === right.item.row &&
    left.item.result === right.item.result &&
    left.item.isRunning === right.item.isRunning &&
    left.cwd === right.cwd &&
    left.isAsking === right.isAsking,
)

export function ToolGroup({ item, cwd }: { item: GroupItem; cwd: string }) {
  const [isOpen, setIsOpen] = useState(false)

  return (
    <div className="tool-group">
      <button type="button" className="ghost tool-line-head" aria-expanded={isOpen} onClick={() => setIsOpen(value => !value)}>
        <span className={`tool-chevron ${isOpen ? 'open' : ''}`}>
          <Icon name="chevron" />
        </span>
        <span className="tool-line-label">{groupLabel(item.tools)}</span>
        <span className="tool-meta">{durationLabel(groupDuration(item.tools))}</span>
      </button>
      {isOpen && (
        <div className="tool-group-body">
          {item.tools.map(tool => (
            <ToolBlock key={tool.row.seq} item={tool} cwd={cwd} isAsking={false} />
          ))}
        </div>
      )}
    </div>
  )
}
