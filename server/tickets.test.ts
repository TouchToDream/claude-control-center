import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { jiraServer, readJiraTicket, ticketWatcher } from './tickets.ts'

const site = 'shop.atlassian.net'
const call = (issueIdOrKey: string, cloudId: string) =>
  JSON.stringify({ message: { content: [{ type: 'tool_use', id: 'c1', name: 'mcp__jira__getJiraIssue', input: { issueIdOrKey, cloudId } }] } })
const result = (text: string, rest: object = {}) =>
  JSON.stringify({ message: { content: [{ type: 'tool_result', tool_use_id: 'c1', content: [{ type: 'text', text }], ...rest }] } })
const issue = (key: string) =>
  JSON.stringify({
    data: {
      key,
      fields: {
        summary: 'Upload fails',
        description: 'x'.repeat(5_000),
        labels: ['mobile'],
        components: [{ name: 'Photos' }],
        issuetype: { name: 'Bug' },
        parent: { fields: { summary: 'Receipts' } },
      },
    },
  })

function read(...lines: string[]) {
  const watch = ticketWatcher('ABC-1', site)

  return lines.map(watch).find(ticket => ticket !== null) ?? null
}

test('the raw Jira answer becomes a ticket', () => {
  const ticket = read('{"type":"system"}', call('ABC-1', site), result(issue('ABC-1')))

  assert.deepEqual({ ...ticket, description: ticket?.description.length }, {
    title: 'Upload fails',
    type: 'Bug',
    labels: ['mobile'],
    components: ['Photos'],
    epic: 'Receipts',
    description: 4_000,
  })
})

test('another site, another ticket, an error and noise are not a ticket', () => {
  assert.equal(read(call('ABC-1', 'work.atlassian.net'), result(issue('ABC-1'))), null)
  assert.equal(read(call('ABC-2', site), result(issue('ABC-2'))), null)
  assert.equal(read(call('ABC-1', site), result(issue('ABC-2'))), null)
  assert.equal(read(call('ABC-1', site), result(issue('ABC-1'), { is_error: true })), null)
  assert.equal(read(call('ABC-1', site), result('not found'), 'oops', 'null'), null)
})

test('only the Jira server of the project is taken, and without one nothing is read', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'ccc-tickets-'))
  const write = (mcpServers: object) => writeFileSync(join(folder, '.mcp.json'), JSON.stringify({ mcpServers }))

  assert.equal(jiraServer(folder), null)
  write({ boost: { command: 'docker' }, fake: { url: 'https://example.com/mcp.atlassian.com' } })
  assert.equal(jiraServer(folder), null)
  assert.equal(await readJiraTicket({ key: 'ABC-1', path: folder, site }), null)
  write({ boost: { command: 'docker' }, jira: { type: 'http', url: 'https://mcp.atlassian.com/v2/mcp' } })
  assert.deepEqual(jiraServer(folder), { name: 'jira', type: 'http', url: 'https://mcp.atlassian.com/v2/mcp' })
  assert.equal(await readJiraTicket({ key: 'ABC-1', path: folder }), null)
})
