import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

export type TicketRef = { key: string; path: string; site?: string }

export type Ticket = { title: string; type: string; labels: string[]; components: string[]; epic: string; description: string }

export type ReadTicket = (ticket: TicketRef) => Promise<Ticket | null>

type JiraServer = { name: string; type: string; url: string }

type JiraFields = {
  summary?: unknown
  description?: unknown
  labels?: unknown
  components?: unknown
  issuetype?: { name?: unknown }
  parent?: { fields?: { summary?: unknown } }
}

type Block = {
  type?: string
  id?: string
  name?: string
  input?: { cloudId?: unknown; issueIdOrKey?: unknown }
  tool_use_id?: string
  is_error?: boolean
  content?: unknown
}

const MODEL = 'haiku'
const TIMEOUT_MS = 20_000
const DESCRIPTION_LIMIT = 4_000
const JIRA_HOST = 'mcp.atlassian.com'
const TOOL = 'getJiraIssue'
const SYSTEM = `Load the ${TOOL} tool and call it once with exactly the given issueIdOrKey and cloudId. Then answer "done".`

export function jiraServer(projectPath: string): JiraServer | null {
  try {
    const { mcpServers = {} } = JSON.parse(readFileSync(join(projectPath, '.mcp.json'), 'utf8')) as {
      mcpServers?: Record<string, { type?: string; url?: string }>
    }
    const found = Object.entries(mcpServers).find(([, server]) => URL.parse(server.url ?? '')?.host === JIRA_HOST)

    return found === undefined ? null : { name: found[0], type: found[1].type ?? 'http', url: found[1].url ?? '' }
  } catch {
    return null
  }
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function names(value: unknown): string[] {
  return (Array.isArray(value) ? value : []).map(item => text(typeof item === 'string' ? item : item?.name)).filter(name => name !== '')
}

function parseIssue(content: unknown, key: string): Ticket | null {
  const raw = Array.isArray(content) ? content.map(part => text(part?.text)).join('') : text(content)

  try {
    const parsed = JSON.parse(raw) as { data?: unknown }
    const issue = (parsed.data ?? parsed) as { key?: unknown; fields?: JiraFields }
    const title = text(issue.fields?.summary)

    if (issue.key !== key || title === '') {
      return null
    }

    return {
      title,
      type: text(issue.fields?.issuetype?.name),
      labels: names(issue.fields?.labels),
      components: names(issue.fields?.components),
      epic: text(issue.fields?.parent?.fields?.summary),
      description: text(issue.fields?.description).slice(0, DESCRIPTION_LIMIT),
    }
  } catch {
    return null
  }
}

/** Takes the raw Jira answer out of the event stream, and only the answer to a call for this very ticket and site. */
export function ticketWatcher(key: string, site: string): (line: string) => Ticket | null {
  const calls = new Set<string>()

  return line => {
    let blocks: unknown

    try {
      blocks = (JSON.parse(line) as { message?: { content?: unknown } }).message?.content
    } catch {
      return null
    }

    for (const block of (Array.isArray(blocks) ? blocks : []) as Block[]) {
      const isOurs = block.name?.endsWith(`__${TOOL}`) === true && block.input?.issueIdOrKey === key && block.input.cloudId === site

      if (block.type === 'tool_use' && isOurs && block.id !== undefined) {
        calls.add(block.id)
      }

      if (block.type === 'tool_result' && block.is_error !== true && calls.has(block.tool_use_id ?? '')) {
        const ticket = parseIssue(block.content, key)

        if (ticket !== null) {
          return ticket
        }
      }
    }

    return null
  }
}

export const readJiraTicket: ReadTicket = ({ key, path, site }) => {
  const server = jiraServer(path)

  if (site === undefined || server === null) {
    return Promise.resolve(null)
  }

  return new Promise(done => {
    const { CLAUDECODE: _parent, CLAUDE_CODE_CHILD_SESSION: _child, ...env } = process.env
    const watch = ticketWatcher(key, site)
    const child = spawn(
      'claude',
      [
        '-p',
        '--model', MODEL,
        '--tools', 'ToolSearch',
        '--strict-mcp-config',
        '--mcp-config', JSON.stringify({ mcpServers: { [server.name]: { type: server.type, url: server.url } } }),
        '--allowedTools', `mcp__${server.name}__${TOOL}`,
        '--setting-sources', '',
        '--no-session-persistence',
        '--verbose',
        '--output-format', 'stream-json',
        '--system-prompt', SYSTEM,
      ],
      { cwd: homedir(), env, timeout: TIMEOUT_MS },
    )

    createInterface({ input: child.stdout }).on('line', line => {
      const ticket = watch(line)

      if (ticket !== null) {
        done(ticket)
        child.kill()
      }
    }).on('close', () => done(null))
    child.stderr.resume()
    child.stdin.on('error', () => {})
    child.on('error', () => done(null))
    child.stdin.end(`issueIdOrKey: ${key}\ncloudId: ${site}`)
  })
}
