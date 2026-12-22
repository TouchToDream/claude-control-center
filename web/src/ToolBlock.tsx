import { memo, useMemo, useState } from 'react'
import { cleanOutput, diffLines, groupLabel, linesLabel, parseDetail, preview, shortPath } from './transcript.ts'
import type { GroupItem, ToolItem } from './transcript.ts'

const OUTPUT_LINES = 4
const DIFF_LINES = 14
const COMMAND_LINES = 3
const QUIET_TOOLS = new Set(['Read', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'ToolSearch', 'Skill'])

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

export const ToolBlock = memo(
  function ToolBlock({ item, cwd, isAsking }: { item: ToolItem; cwd: string; isAsking: boolean }) {
    const { row, result } = item
    const detail = parseDetail(row.detail)
    const isShell = row.tool === 'Bash'
    const isError = result?.isError === true
    const state = result === null ? 'running' : isError ? 'failed' : 'done'
    const output = result === null ? '' : cleanOutput(result.text)
    const isShownInAsk = isAsking && result === null
    const isQuiet = QUIET_TOOLS.has(row.tool ?? '') && !isError
    const counts =
      detail.after === undefined ? null : diffLines(detail.before ?? '', detail.after)
    const added = counts?.filter(piece => piece.sign === '+').length ?? 0
    const removed = counts?.filter(piece => piece.sign === '-').length ?? 0

    return (
      <div className={`tool ${state}`}>
        <div className="tool-head">
          <span className="tool-dot" aria-hidden="true" />
          <span className="tool-name">{row.tool}</span>
          <span className={isShell ? 'tool-note' : 'tool-target mono'}>
            {isShell ? (detail.description ?? '') : row.text === row.tool ? '' : shortPath(row.text, cwd)}
          </span>
          {counts !== null && (
            <span className="tool-counts mono">
              <span className="text-added">+{added}</span> <span className="text-fail">−{removed}</span>
            </span>
          )}
        </div>
        {isShell && !isShownInAsk && <Command text={detail.command ?? row.text} />}
        {detail.after !== undefined && !isShownInAsk && <DiffPreview before={detail.before ?? ''} after={detail.after} />}
        {!isQuiet && output !== '' && <Output text={output} isError={isError} />}
      </div>
    )
  },
  (left, right) =>
    left.item.row === right.item.row &&
    left.item.result === right.item.result &&
    left.cwd === right.cwd &&
    left.isAsking === right.isAsking,
)

export function ToolGroup({ item, cwd }: { item: GroupItem; cwd: string }) {
  return (
    <details className="tool-group">
      <summary>{groupLabel(item.tools)}</summary>
      <div className="tool-group-body">
        {item.tools.map(tool => (
          <ToolBlock key={tool.row.seq} item={tool} cwd={cwd} isAsking={false} />
        ))}
      </div>
    </details>
  )
}
