import assert from 'node:assert/strict'
import { test } from 'node:test'
import { describeProject, dispatch as dispatchWith, EMPTY_SETTINGS, findTickets, firstPrompt, parseAnswer, parseSettings, systemPrompt } from './dispatcher.ts'
import type { DispatchRequest } from './dispatcher.ts'
import type { Ticket } from './tickets.ts'

const debug = { name: 'debugging', description: 'Find the cause' }
const project = (name: string, skills: string[]) =>
  describeProject(
    { path: `/work/${name}`, name, hint: `${name} hint`, isWorktree: false, skills: [...skills.map(skill => ({ name: skill, description: '' })), debug] },
    EMPTY_SETTINGS,
  )
const projects = [project('api', ['php', 'jira']), project('app', [])]
const settings = { projects: {}, prefixes: [{ prefix: 'ABC', path: '/work/api' }], added: [] }
const request = (text: string, changes: Partial<DispatchRequest> = {}): DispatchRequest => ({ text, project: null, attachments: 0, answers: [], ...changes })
const answer = (sessions: object[], rest: object = {}) => async () => ({ summary: 's', question: null, options: [], sessions, ...rest })
const unread = async () => null
const dispatch = (...args: [DispatchRequest, typeof projects, typeof settings, Parameters<typeof dispatchWith>[3]]) => dispatchWith(...args, unread)
const ticket: Ticket = { title: 'Upload fails', type: 'Bug', labels: ['mobile'], components: [], epic: '', description: 'src/photos.ts' }

test('a plan keeps only known projects and the skills they have', async () => {
  const result = await dispatch(
    request('fix login'),
    projects,
    settings,
    answer([
      { project: 'api', name: 'Login', skills: ['php', 'invented', 'debugging'], task: 'fix api' },
      { project: 'nowhere', name: 'x', skills: [], task: 'x' },
      { project: 'app', name: 'App', skills: ['php'], task: '' },
    ]),
  )

  assert.deepEqual(result, {
    kind: 'plan',
    summary: 's',
    tickets: [],
    sessions: [
      { project: '/work/api', name: 'Login', skills: ['php', 'debugging'], task: 'fix api' },
      { project: '/work/app', name: 'App', skills: [], task: 'fix login' },
    ],
  })
})

test('a project the person has chosen is not changed', async () => {
  let prompt = ''
  const result = await dispatch(request('fix login', { project: '/work/app' }), projects, settings, async (_system, text) => {
    prompt = text

    return { sessions: [{ project: 'api', name: 'a', skills: [], task: 't' }, { project: 'app', name: 'b', skills: [], task: 't' }] }
  })

  assert.match(prompt, /chosen the project app/)
  assert.deepEqual(result.kind === 'plan' && result.sessions.map(session => session.name), ['b'])
})

test('a known ticket names the session and points to its project', async () => {
  let prompt = ''
  const result = await dispatch(request('возьми abc-12'), projects, settings, async (_system, text) => {
    prompt = text

    return { sessions: [{ project: 'api', name: 'whatever', skills: ['jira'], task: 't' }] }
  })

  assert.match(prompt, /Ticket ABC-12 belongs to api/)
  assert.equal(result.kind === 'plan' && result.sessions[0]?.name, 'ABC-12')
  assert.deepEqual(findTickets('utf-8, ABC-1, abc-1 і xabc-2, abc-3д', settings.prefixes).map(ticket => ticket.key), ['ABC-1'])
})

test('what the ticket says goes to the dispatcher and outweighs the prefix', async () => {
  let prompt = ''
  const result = await dispatchWith(
    request('do ABC-7'),
    projects,
    settings,
    async (_system, text) => {
      prompt = text

      return { sessions: [{ project: 'app', name: 'x', skills: [], task: 't' }] }
    },
    async () => ticket,
  )

  assert.match(prompt, /<ticket key="ABC-7">\nTitle: Upload fails\nType: Bug\nLabels: mobile\nDescription:\nsrc\/photos\.ts\n<\/ticket>/)
  assert.match(prompt, /Only if the ticket does not show which project it concerns, use api\./)
  assert.doesNotMatch(prompt, /belongs to api/)
  assert.deepEqual(result.kind === 'plan' && [result.tickets, result.sessions[0]?.project], [[{ key: 'ABC-7', title: 'Upload fails' }], '/work/app'])
})

test('a ticket that cannot be read leaves the prefix, and at most three are read', async () => {
  const read: string[] = []
  let prompt = ''
  const ask = async (_system: string, text: string) => {
    prompt = text

    return { sessions: [{ project: 'api', name: 'x', skills: [], task: 't' }] }
  }
  const reader = async ({ key }: { key: string }) => {
    read.push(key)
    throw new Error('jira is down')
  }
  const result = await dispatchWith(request('ABC-1 ABC-2 ABC-3 ABC-4'), projects, settings, ask, reader)

  assert.deepEqual(read, ['ABC-1', 'ABC-2', 'ABC-3'])
  assert.match(prompt, /Ticket ABC-1 belongs to api/)
  assert.equal(result.kind === 'plan' && result.tickets.length, 4)

  await dispatchWith(request('ABC-1', { project: '/work/app' }), projects, settings, ask, reader)
  assert.equal(read.length, 3)
})

test('without a plan there is a question or a card to fill by hand', async () => {
  const asked = await dispatch(request('fix it'), projects, settings, answer([], { question: 'Де?', options: ['api', 'app'] }))
  const empty = await dispatch(request('fix it'), projects, settings, answer([]))
  const failed = await dispatch(request('do ABC-7'), projects, settings, async () => {
    throw new Error('usage limit reached')
  })

  assert.deepEqual(asked, { kind: 'question', question: 'Де?', options: ['api', 'app'] })
  assert.equal(empty.kind, 'manual')
  assert.deepEqual(failed, {
    kind: 'manual',
    message: 'usage limit reached',
    tickets: [{ key: 'ABC-7', title: null }],
    sessions: [{ project: '/work/api', name: 'ABC-7', skills: [], task: 'do ABC-7' }],
  })
})

test('skills every project has are listed once', () => {
  const prompt = systemPrompt(projects)

  assert.equal(prompt.split('- debugging:').length, 2)
  assert.ok(prompt.indexOf('- debugging:') > prompt.indexOf('- app: app hint'))
})

test('the first prompt names skills, the neighbour and the files', () => {
  const prompt = firstPrompt(
    { project: '/work/api', name: 'Login', skills: ['php'], task: '- fix it' },
    [{ name: 'App', projectName: 'app', task: 'fix the screen' }],
    ['/uploads/new-task/a.png'],
  )

  assert.equal(prompt.startsWith('-'), false)
  assert.match(prompt, /підключи скіли: php\./)
  assert.match(prompt, /«App».*fix the screen/)
  assert.ok(prompt.endsWith('[Вкладення: /uploads/new-task/a.png]'))
})

test('an answer without a plan is an error with its text', () => {
  assert.deepEqual(parseAnswer('{"structured_output":{"a":1}}'), { a: 1 })
  assert.throws(() => parseAnswer('{"is_error":true,"result":"limit"}'), /limit/)
  assert.throws(() => parseAnswer('oops'))
})

test('settings are cleaned and wrong prefixes refused', () => {
  assert.deepEqual(parseSettings({ projects: { '/a': { isHidden: true, description: ' x ' } }, prefixes: [{ prefix: 'abc', path: '/a' }] }), {
    projects: { '/a': { isHidden: true, description: 'x' } },
    prefixes: [{ prefix: 'ABC', path: '/a' }],
    added: [],
  })
  assert.equal(parseSettings({ projects: {}, prefixes: [{ prefix: 'A-', path: '/a' }] }), null)
  assert.equal(parseSettings({ projects: {}, prefixes: [{ prefix: 'AB', path: '/a' }, { prefix: 'ab', path: '/b' }] }), null)
  assert.equal(parseSettings(null), null)
  assert.deepEqual(parseSettings({ projects: {}, prefixes: [], added: ['/b', '/b', 'c', 1] })?.added, ['/b'])
  assert.deepEqual(parseSettings({ projects: {}, prefixes: [] }, { ...EMPTY_SETTINGS, added: ['/kept'] })?.added, ['/kept'])

  const site = (value: string) => parseSettings({ projects: {}, prefixes: [{ prefix: 'AB', path: '/a', site: value }] })

  assert.equal(site(' https://Shop.atlassian.net/browse/AB-1 ')?.prefixes[0]?.site, 'shop.atlassian.net')
  assert.deepEqual(site('')?.prefixes, [{ prefix: 'AB', path: '/a' }])
  assert.equal(site('example.com'), null)
})
