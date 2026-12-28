import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join } from 'node:path'

export type Skill = { name: string; description: string }

export type Project = {
  path: string
  name: string
  hint: string
  isWorktree: boolean
  skills: Skill[]
}

const HINT_LIMIT = 200
const SKILL_LIMIT = 240
const HEAD_LIMIT = 8000

type PluginInstall = { scope?: string; projectPath?: string; installPath?: string }

function readText(path: string): string | null {
  try {
    return readFileSync(path, 'utf8').slice(0, HEAD_LIMIT)
  } catch {
    return null
  }
}

function readObject(path: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'))

    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

function isDirectory(path: string): boolean {
  return statSync(path, { throwIfNoEntry: false })?.isDirectory() === true
}

function childrenOf(path: string): string[] {
  try {
    return readdirSync(path)
  } catch {
    return []
  }
}

function shorten(text: string, limit: number): string {
  const line = text.replace(/\s+/g, ' ').trim()

  return line.length <= limit ? line : `${line.slice(0, limit - 1).trimEnd()}…`
}

export function frontmatter(text: string): Record<string, string> {
  const body = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? ''
  const fields: Record<string, string> = {}
  let current: string | null = null

  for (const line of body.split(/\r?\n/)) {
    const field = /^([A-Za-z_-]+):\s*(.*)$/.exec(line)

    if (field?.[1] !== undefined) {
      current = field[1]
      fields[current] = /^[>|][+-]?$/.test(field[2] ?? '') ? '' : (field[2] ?? '')
    } else if (current !== null && /^\s+\S/.test(line)) {
      fields[current] = `${fields[current]} ${line.trim()}`.trim()
    }
  }

  return Object.fromEntries(
    Object.entries(fields).map(([name, value]) => [name, value.replace(/^(["'])([\s\S]*)\1$/, '$2').replace(/\\"/g, '"')]),
  )
}

function skillsIn(folder: string, prefix = ''): Skill[] {
  return childrenOf(folder).flatMap(name => {
    const text = name.startsWith('.') ? null : readText(join(folder, name, 'SKILL.md'))

    if (text === null) {
      return []
    }

    const fields = frontmatter(text)

    return fields['disable-model-invocation'] === 'true'
      ? []
      : [{ name: `${prefix}${name}`, description: shorten(fields.description ?? '', SKILL_LIMIT) }]
  })
}

function enabledPlugins(path: string): Record<string, unknown> {
  return (readObject(path).enabledPlugins ?? {}) as Record<string, unknown>
}

function pluginSkills(project: string, claudeHome: string): Skill[] {
  const enabled = {
    ...enabledPlugins(join(claudeHome, 'settings.json')),
    ...enabledPlugins(join(project, '.claude', 'settings.json')),
    ...enabledPlugins(join(project, '.claude', 'settings.local.json')),
  }
  const installed = (readObject(join(claudeHome, 'plugins', 'installed_plugins.json')).plugins ?? {}) as Record<
    string,
    PluginInstall[]
  >

  return Object.entries(installed).flatMap(([id, installs]) => {
    const install = Array.isArray(installs)
      ? installs.find(item => item.scope === 'user' || item.projectPath === project)
      : undefined

    return enabled[id] === true && install?.installPath !== undefined
      ? skillsIn(join(install.installPath, 'skills'), `${id.split('@')[0]}:`)
      : []
  })
}

export function projectHint(path: string): string {
  for (const file of ['CLAUDE.md', '.claude/CLAUDE.md', 'README.md']) {
    const line = (readText(join(path, file)) ?? '')
      .split(/\r?\n/)
      .find(candidate => /^[\p{L}\p{N}*_`[]/u.test(candidate) && candidate.length > 30 && !candidate.includes('provides guidance to Claude Code'))

    if (line !== undefined) {
      return shorten(line.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`]/g, ''), HINT_LIMIT)
    }
  }

  return ''
}

export function readProject(path: string, claudeHome = join(homedir(), '.claude')): Project {
  const skills = [
    ...skillsIn(join(path, '.claude', 'skills')),
    ...skillsIn(join(claudeHome, 'skills')),
    ...pluginSkills(path, claudeHome),
  ]

  return {
    path,
    name: basename(path),
    hint: projectHint(path),
    isWorktree: statSync(join(path, '.git'), { throwIfNoEntry: false })?.isFile() === true,
    skills: skills.filter((skill, index) => skills.findIndex(other => other.name === skill.name) === index),
  }
}

export function resolveProject(input: string, home = homedir()): string | null {
  const path = input.trim().replace(/^~(?=\/|$)/, home)

  if (!isAbsolute(path) || !isDirectory(path)) {
    return null
  }

  const real = realpathSync(path)

  return real === '/' || real === realpathSync(home) ? null : real
}

export function findProjects(roots: readonly string[], home = homedir()): string[] {
  const isProject = (path: string) => path !== home && path !== '/' && !/\/\./.test(path) && isDirectory(path)
  const known = [...new Set(roots)].filter(isProject)
  const parents = [...new Set(known.map(dirname))].filter(path => path !== home && path !== '/')
  const neighbours = parents.flatMap(parent =>
    childrenOf(parent)
      .map(name => join(parent, name))
      .filter(path => isProject(path) && existsSync(join(path, '.git'))),
  )

  return [...new Set([...known, ...neighbours])].sort((left, right) => basename(left).localeCompare(basename(right)))
}
