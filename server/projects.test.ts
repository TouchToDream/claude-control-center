import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { findProjects, frontmatter, readProject, resolveProject } from './projects.ts'

function write(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

test('projects are known roots and git repositories next to them', () => {
  const home = mkdtempSync(join(tmpdir(), 'ccc-home-'))

  mkdirSync(join(home, 'Projects/one/.git'), { recursive: true })
  mkdirSync(join(home, 'Projects/two/.git'), { recursive: true })
  mkdirSync(join(home, 'Projects/notes'), { recursive: true })
  mkdirSync(join(home, 'alone'), { recursive: true })
  mkdirSync(join(home, 'stranger/.git'), { recursive: true })
  mkdirSync(join(home, 'Projects/one/.worktrees/x'), { recursive: true })

  const found = findProjects(
    ['Projects/one', 'Projects/one/.worktrees/x', 'alone', 'gone'].map(path => join(home, path)).concat(home),
    home,
  )

  assert.deepEqual(found, [join(home, 'alone'), join(home, 'Projects/one'), join(home, 'Projects/two')])
})

test('a folder can be named by a person, but not the home folder or a file', () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'ccc-home-')))
  const tool = join(home, 'tool')

  mkdirSync(tool)
  write(join(home, 'file'), 'x')
  symlinkSync(tool, join(home, 'link'))

  assert.deepEqual(['~/tool', ` ${tool}/ `, join(home, 'link')].map(path => resolveProject(path, home)), [tool, tool, tool])
  assert.deepEqual(['', 'tool', '~', '/', '~/gone', '~/file', '~/tool/..'].map(path => resolveProject(path, home)), Array(7).fill(null))
})

test('skills come from the project, the person and enabled plugins', () => {
  const root = mkdtempSync(join(tmpdir(), 'ccc-skills-'))
  const project = join(root, 'shop')
  const claude = join(root, 'claude')
  const skill = (path: string, extra = '') => write(join(path, 'SKILL.md'), `---\nname: x\ndescription: "About it"\n${extra}---\ntext`)

  write(join(project, '.git'), 'gitdir: elsewhere')
  write(join(project, 'README.md'), '# Shop\n\n![logo](a.png)\n\nThe **online** store of a [flower](http://x) company.\n')
  skill(join(project, '.claude/skills/php'))
  skill(join(project, '.claude/skills/manual'), 'disable-model-invocation: true\n')
  skill(join(claude, 'skills/own'))
  skill(join(root, 'on/skills/debug'))
  skill(join(root, 'off/skills/never'))
  skill(join(root, 'other/skills/foreign'))
  write(join(claude, 'settings.json'), JSON.stringify({ enabledPlugins: { 'on@m': true, 'off@m': false, 'other@m': true } }))
  write(
    join(claude, 'plugins/installed_plugins.json'),
    JSON.stringify({
      plugins: {
        'on@m': [{ scope: 'user', installPath: join(root, 'on') }],
        'off@m': [{ scope: 'user', installPath: join(root, 'off') }],
        'other@m': [{ scope: 'project', projectPath: '/elsewhere', installPath: join(root, 'other') }],
      },
    }),
  )

  const read = readProject(project, claude)

  assert.deepEqual(read.skills.map(item => item.name), ['php', 'own', 'on:debug'])
  assert.equal(read.skills[0]?.description, 'About it')
  assert.equal(read.hint, 'The online store of a flower company.')
  assert.equal(read.isWorktree, true)
})

test('a description may span lines', () => {
  assert.equal(frontmatter('---\nname: a\ndescription: >-\n  First\n  second\n---\n').description, 'First second')
  assert.deepEqual(frontmatter('no fields'), {})
})
