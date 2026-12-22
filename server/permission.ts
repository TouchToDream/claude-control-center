import { clip, redact } from '../mod/hooks/redact.ts'
import type { Ask } from './types.ts'

const SUMMARY_LIMIT = 300
const DETAIL_LIMIT = 16_000
const QUESTION_TOOL = 'AskUserQuestion'
const TERMINAL_ONLY_TOOLS = new Set(['ExitPlanMode'])
const SUMMARY_FIELDS = ['command', 'file_path', 'notebook_path', 'pattern', 'url', 'query', 'description', 'prompt']

export type PermissionInput = {
  session_id?: unknown
  tool_name?: unknown
  tool_input?: unknown
  agent_id?: unknown
}

export type NewAsk = Omit<Ask, 'status' | 'answer' | 'createdAt' | 'updatedAt'>

export function permissionAsk(input: PermissionInput, id: string): NewAsk | null {
  if (typeof input.session_id !== 'string' || typeof input.tool_name !== 'string' || input.tool_name === QUESTION_TOOL) {
    return null
  }

  const tool = input.tool_name
  const fields = (typeof input.tool_input === 'object' && input.tool_input !== null ? input.tool_input : {}) as Record<string, unknown>
  const summary = SUMMARY_FIELDS.map(name => fields[name]).find(value => typeof value === 'string' && value !== '')
  const isTerminalOnly = TERMINAL_ONLY_TOOLS.has(tool)

  return {
    id,
    sessionId: input.session_id,
    kind: 'permission',
    tool,
    summary: clip(redact(String(summary ?? tool)), SUMMARY_LIMIT),
    detail: clip(redact(JSON.stringify(fields, null, 2)), DETAIL_LIMIT),
    agentId: typeof input.agent_id === 'string' ? input.agent_id : null,
    answerable: !isTerminalOnly,
    blockedBy: isTerminalOnly ? tool : null,
  }
}

export function permissionDecision(ask: Ask | null): object | null {
  const answer = ask?.status === 'answered' ? (ask.answer as { decision?: unknown; message?: unknown } | null) : null

  if (answer?.decision !== 'allow' && answer?.decision !== 'deny') {
    return null
  }

  const decision =
    answer.decision === 'allow'
      ? { behavior: 'allow' }
      : { behavior: 'deny', message: typeof answer.message === 'string' ? answer.message : 'Відхилено в панелі' }

  return { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision } }
}
