import { useState } from 'react'
import { findProject, saveDispatcher } from './api.ts'
import { Dropdown } from './Dropdown.tsx'
import { Icon } from './Icon.tsx'
import type { Catalog } from './model.ts'

const PREFIX = /^[A-Z][A-Z0-9]{1,9}$/
const SITE = /^(https?:\/\/)?[a-z0-9-]+\.atlassian\.net(\/.*)?$/i

export function DispatcherSettingsForm({
  catalog,
  onSaved,
  onCancel,
}: {
  catalog: Catalog
  onSaved: (catalog: Catalog) => void
  onCancel: () => void
}) {
  const [projects, setProjects] = useState(catalog.projects)
  const [prefixes, setPrefixes] = useState(catalog.prefixes)
  const [newPath, setNewPath] = useState('')
  const [pathError, setPathError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const nameOf = (path: string) => projects.find(project => project.path === path)?.name

  const add = () => {
    if (newPath.trim() === '') {
      return
    }

    findProject(newPath)
      .then(found => {
        setProjects(current =>
          current.some(item => item.path === found.path)
            ? current.map(item => (item.path === found.path ? { ...item, isHidden: false, isAdded: true } : item))
            : [...current, found],
        )
        setNewPath('')
        setPathError(null)
      })
      .catch((failure: Error) =>
        setPathError(failure.message === 'no_folder' ? 'Такої теки немає. Потрібен повний шлях або шлях від ~' : 'Не вдалося додати проєкт'),
      )
  }

  const save = () => {
    const isValid = prefixes.every(item => PREFIX.test(item.prefix) && item.path !== '')
    const isUnique = new Set(prefixes.map(item => item.prefix)).size === prefixes.length

    if (prefixes.some(item => (item.site ?? '').trim() !== '' && !SITE.test((item.site ?? '').trim()))) {
      setError('Сайт Jira має вигляд назва.atlassian.net')

      return
    }

    if (!isValid || !isUnique) {
      setError(isUnique ? 'Для кожного префікса потрібні латинські літери й проєкт' : 'Префікси не мають повторюватися')

      return
    }

    saveDispatcher({
      projects: Object.fromEntries(projects.map(({ path, isHidden, description }) => [path, { isHidden, description }])),
      prefixes,
      added: projects.filter(project => project.isAdded).map(project => project.path),
    })
      .then(onSaved)
      .catch(() => setError('Не вдалося зберегти'))
  }

  return (
    <>
      <h1>Проєкти для диспетчера</h1>
      <p className="muted small">
        Диспетчер вибирає за описом і скілами. Знятий прапорець ховає проєкт. Якщо опису немає, диспетчер бере рядок із CLAUDE.md.
      </p>
      <div className="task-projects">
        {projects.map(project => {
          const change = (update: { isHidden?: boolean; description?: string }) =>
            setProjects(current => current.map(item => (item.path === project.path ? { ...item, ...update } : item)))

          return (
            <div key={project.path} className={`task-project ${project.isHidden ? 'off' : ''}`}>
              <label title={project.path}>
                <input type="checkbox" checked={!project.isHidden} onChange={event => change({ isHidden: !event.target.checked })} />
                <span className="ellipsis">{project.name}</span>
              </label>
              <input
                className="field"
                aria-label={`Опис ${project.name}`}
                placeholder={project.hint || 'Що це за проєкт'}
                maxLength={400}
                value={project.description}
                onChange={event => change({ description: event.target.value })}
              />
              {project.isAdded && (
                <button
                  type="button"
                  className="ghost task-remove"
                  aria-label={`Прибрати ${project.name}`}
                  title="Прибрати доданий проєкт"
                  onClick={() => setProjects(current => current.filter(item => item.path !== project.path))}
                >
                  <Icon name="close" />
                </button>
              )}
            </div>
          )
        })}
      </div>
      <p className="muted small">Проєкти, де ще не було сесій, можна додати самому: вони лишаться у списку, доки не прибереш.</p>
      <div className="task-row">
        <input
          className="field task-path mono"
          aria-label="Шлях до теки проєкту"
          placeholder="~/назва-теки"
          value={newPath}
          onChange={event => setNewPath(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Enter') {
              event.preventDefault()
              add()
            }
          }}
        />
        <button type="button" className="action" disabled={newPath.trim() === ''} onClick={add}>
          <Icon name="plus" />
          Додати проєкт
        </button>
      </div>
      {pathError !== null && <p className="small text-fail">{pathError}</p>}
      <h2>Тикети Jira</h2>
      <p className="muted small">Якщо вказано сайт, диспетчер читає тикет через Jira з .mcp.json цього проєкту й вибирає проєкт за змістом. Інакше тикет типово йде в цей проєкт.</p>
      {prefixes.map((item, index) => {
        const change = (update: Partial<typeof item>) =>
          setPrefixes(current => current.map((other, position) => (position === index ? { ...other, ...update } : other)))

        return (
          <div key={index} className="task-row">
            <input
              className="field task-prefix mono"
              aria-label="Префікс"
              placeholder="ABC"
              maxLength={10}
              value={item.prefix}
              onChange={event => change({ prefix: event.target.value.toUpperCase().trim() })}
            />
            <span className="muted">→</span>
            <Dropdown
              label={nameOf(item.path) ?? 'вибери проєкт'}
              ariaLabel="Проєкт для префікса"
              title={item.path}
              options={projects.filter(project => !project.isHidden).map(project => ({ value: project.path, label: project.name }))}
              value={item.path}
              isChanged={false}
              isDisabled={false}
              onChange={path => change({ path: path ?? '' })}
            />
            <input
              className="field task-path mono"
              aria-label="Сайт Jira"
              placeholder="назва.atlassian.net"
              value={item.site ?? ''}
              onChange={event => change({ site: event.target.value })}
            />
            <button
              type="button"
              className="ghost task-remove"
              aria-label={`Прибрати ${item.prefix}`}
              onClick={() => setPrefixes(current => current.filter((_, position) => position !== index))}
            >
              <Icon name="close" />
            </button>
          </div>
        )
      })}
      <div className="task-row">
        <button type="button" className="action" onClick={() => setPrefixes(current => [...current, { prefix: '', path: '' }])}>
          <Icon name="plus" />
          Префікс
        </button>
      </div>
      {error !== null && <p className="small text-fail">{error}</p>}
      <div className="task-row end">
        <button type="button" className="action" onClick={onCancel}>
          Скасувати
        </button>
        <button type="button" className="primary" onClick={save}>
          Зберегти
        </button>
      </div>
    </>
  )
}
