import { useEffect, useRef, useState } from 'react'
import { loadCatalog, uploadTaskFile } from './api.ts'
import { AttachmentChip, attachFiles, hasFiles } from './AttachmentChip.tsx'
import { DispatcherSettingsForm } from './DispatcherSettingsForm.tsx'
import { Dropdown } from './Dropdown.tsx'
import { Icon } from './Icon.tsx'
import type { Attachment, Catalog, CatalogProject } from './model.ts'
import { changeTask, emptyTask, isLaunchable, launch, planByHand, requestPlan } from './newTask.ts'
import type { Task, TaskCard } from './newTask.ts'

const AUTO = 'визначить диспетчер'

function sessionsLabel(count: number): string {
  if (count === 1) {
    return 'Запустити'
  }

  return `Запустити ${count} сесії`.replace(/(\d+) сесії$/, (_, digits: string) => `${digits} ${Number(digits) < 5 ? 'сесії' : 'сесій'}`)
}

function setAttachments(update: (current: Attachment[]) => Attachment[]): void {
  changeTask(current => ({ attachments: update(current.attachments) }))
}

const addFiles = (files: readonly File[]) => attachFiles(files, setAttachments, uploadTaskFile)

function projectOptions(projects: readonly CatalogProject[], chosen: string | null) {
  return projects
    .filter(project => !project.isHidden || project.path === chosen)
    .map(project => ({ value: project.path, label: project.name }))
}

function EditForm({ task, projects, focusRequest }: { task: Task; projects: readonly CatalogProject[]; focusRequest: number }) {
  const [isDragging, setIsDragging] = useState(false)
  const field = useRef<HTMLTextAreaElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const isUploading = task.attachments.some(item => item.status === 'uploading')
  const isThinking = task.phase === 'thinking'
  const canSend = task.text.trim() !== '' && !isUploading && !isThinking
  const chosen = projects.find(project => project.path === task.project)

  useEffect(() => field.current?.focus(), [focusRequest])

  return (
    <div
      className={`task-form ${isDragging ? 'dragging' : ''}`}
      onDragOver={event => {
        if (hasFiles(event)) {
          event.preventDefault()
          setIsDragging(true)
        }
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={event => {
        event.preventDefault()
        setIsDragging(false)
        addFiles([...event.dataTransfer.files])
      }}
    >
      <textarea
        ref={field}
        autoFocus
        rows={5}
        className="field"
        aria-label="Опис задачі"
        placeholder="Наприклад: почини логін на бекенді, або: візьми в роботу ABC-123"
        value={task.text}
        readOnly={isThinking}
        onChange={event => changeTask({ text: event.target.value })}
        onKeyDown={event => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault()

            if (canSend) {
              void requestPlan([])
            }
          }
        }}
        onPaste={event => {
          const files = [...event.clipboardData.files]

          if (files.length > 0) {
            event.preventDefault()
            addFiles(files)
          }
        }}
      />
      {task.attachments.length > 0 && (
        <div className="attachments">
          {task.attachments.map(item => (
            <AttachmentChip
              key={item.key}
              item={item}
              onRemove={() => setAttachments(current => current.filter(other => other.key !== item.key))}
            />
          ))}
        </div>
      )}
      <div className="task-row">
        <button
          type="button"
          className="action"
          title="Додати файл або скріншот. Можна вставити з буфера чи перетягнути"
          onClick={() => picker.current?.click()}
        >
          <Icon name="clip" />
          Файл
        </button>
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          onChange={event => {
            addFiles([...(event.target.files ?? [])])
            event.target.value = ''
          }}
        />
        <span className="small muted">Проєкт:</span>
        <Dropdown
          label={chosen?.name ?? AUTO}
          ariaLabel="Проєкт"
          title="Якщо вибрати проєкт, диспетчер підбере лише скіли й назву"
          options={[{ value: null, label: AUTO }, ...projectOptions(projects, task.project)]}
          value={task.project}
          isChanged={task.project !== null}
          isDisabled={isThinking}
          onChange={project => changeTask({ project })}
        />
        <span className="task-spacer" />
        {!isThinking && (
          <button type="button" className="ghost task-link small" disabled={!canSend} onClick={planByHand}>
            Без диспетчера
          </button>
        )}
        {isThinking && (
          <button type="button" className="ghost task-link small" onClick={() => changeTask({ phase: 'edit' })}>
            Скасувати
          </button>
        )}
        <button type="button" className="primary" disabled={!canSend} onClick={() => void requestPlan([])}>
          {isThinking ? 'Розбираю…' : 'Далі'}
        </button>
      </div>
    </div>
  )
}

function Question({ task }: { task: Task }) {
  const [answer, setAnswer] = useState('')
  const reply = (text: string) => void requestPlan([...task.answers, { question: task.question, answer: text }])

  return (
    <section className="task-question" aria-label="Питання диспетчера">
      <p>{task.question}</p>
      <div className="task-options">
        {task.options.map(option => (
          <button type="button" className="action" key={option} onClick={() => reply(option)}>
            {option}
          </button>
        ))}
      </div>
      <form
        className="task-row"
        onSubmit={event => {
          event.preventDefault()

          if (answer.trim() !== '') {
            reply(answer.trim())
          }
        }}
      >
        <input
          autoFocus
          className="field"
          aria-label="Своя відповідь"
          placeholder="Або напиши свою відповідь"
          value={answer}
          onChange={event => setAnswer(event.target.value)}
        />
        <button type="submit" className="primary" disabled={answer.trim() === ''}>
          Відповісти
        </button>
      </form>
    </section>
  )
}

function Card({ card, projects }: { card: TaskCard; projects: readonly CatalogProject[] }) {
  const project = projects.find(candidate => candidate.path === card.project)
  const skills = project?.skills ?? []
  const isLocked = card.status === 'starting' || card.status === 'started'
  const change = (update: Partial<TaskCard>) =>
    changeTask(current => ({ cards: current.cards.map(item => (item.key === card.key ? { ...item, ...update } : item)) }))

  return (
    <article className={`task-card ${card.isChosen ? '' : 'off'} ${card.status}`}>
      <div className="task-row">
        <input
          type="checkbox"
          aria-label={`Запустити «${card.name || 'без назви'}»`}
          checked={card.isChosen}
          disabled={isLocked}
          onChange={event => change({ isChosen: event.target.checked })}
        />
        <Dropdown
          label={project?.name ?? 'вибери проєкт'}
          ariaLabel="Проєкт сесії"
          title={card.project}
          options={projectOptions(projects, card.project)}
          value={card.project}
          isChanged={card.project === ''}
          isDisabled={isLocked}
          onChange={path => {
            const next = projects.find(candidate => candidate.path === path)

            change({
              project: path ?? '',
              skills: card.skills.filter(name => next?.skills.some(skill => skill.name === name)),
            })
          }}
        />
        <input
          className="field task-name"
          aria-label="Назва сесії"
          placeholder="Назва сесії"
          maxLength={60}
          value={card.name}
          disabled={isLocked}
          onChange={event => change({ name: event.target.value })}
        />
      </div>
      <div className="task-skills">
        {card.skills.map(name => (
          <span key={name} className="skill mono" title={skills.find(skill => skill.name === name)?.description}>
            {name}
            {!isLocked && (
              <button
                type="button"
                className="ghost"
                aria-label={`Прибрати скіл ${name}`}
                onClick={() => change({ skills: card.skills.filter(other => other !== name) })}
              >
                <Icon name="close" />
              </button>
            )}
          </span>
        ))}
        {!isLocked && skills.length > card.skills.length && (
          <Dropdown
            label="+ скіл"
            ariaLabel="Додати скіл"
            title="Додати скіл"
            options={skills.filter(skill => !card.skills.includes(skill.name)).map(skill => ({ value: skill.name, label: skill.name }))}
            value={null}
            isChanged={false}
            isDisabled={false}
            onChange={name => name !== null && change({ skills: [...card.skills, name] })}
          />
        )}
      </div>
      <textarea
        className="field task-text"
        aria-label="Задача для сесії"
        value={card.task}
        disabled={isLocked}
        onChange={event => change({ task: event.target.value })}
      />
      {card.status === 'failed' && <p className="small text-fail">Не запустилася: {card.error}</p>}
      {card.status === 'started' && (
        <p className="small">
          Запущено.{' '}
          <button type="button" className="ghost task-link" onClick={() => changeTask({ opening: card.startedId })}>
            Відкрити ›
          </button>
        </p>
      )}
    </article>
  )
}

function Plan({ task, projects }: { task: Task; projects: readonly CatalogProject[] }) {
  const button = useRef<HTMLButtonElement>(null)
  const count = task.cards.filter(isLaunchable).length
  const isStarting = task.cards.some(card => card.status === 'starting')
  const hasFailed = task.cards.some(card => card.status === 'failed')

  useEffect(() => button.current?.focus(), [])

  return (
    <section className="task-plan" aria-label="План">
      {task.tickets.map(ticket => (
        <p key={ticket.key} className="small">
          <span className="mono">{ticket.key}</span>{' '}
          {ticket.title ?? <span className="muted">тикет не прочитано, підказка лише за префіксом</span>}
        </p>
      ))}
      {task.summary !== '' && <p className="muted">{task.summary}</p>}
      {task.cards.map(card => (
        <Card key={card.key} card={card} projects={projects} />
      ))}
      <div className="task-row end">
        <button type="button" className="action" disabled={isStarting} onClick={() => changeTask({ phase: 'edit', error: null })}>
          Змінити запит
        </button>
        <button ref={button} type="button" className="primary" disabled={count === 0 || isStarting} onClick={() => void launch()}>
          {isStarting ? 'Запускаю…' : hasFailed ? 'Спробувати ще' : sessionsLabel(count)}
        </button>
      </div>
    </section>
  )
}

export function NewTaskScreen({ task, focusRequest }: { task: Task; focusRequest: number }) {
  const [catalog, setCatalog] = useState<Catalog>({ projects: [], prefixes: [] })
  const [isTuning, setIsTuning] = useState(false)
  const [hasCatalogFailed, setHasCatalogFailed] = useState(false)
  const isEditing = task.phase === 'edit' || task.phase === 'thinking'

  useEffect(() => {
    loadCatalog(task.project)
      .then(loaded => {
        setCatalog(loaded)
        setHasCatalogFailed(false)
      })
      .catch(() => setHasCatalogFailed(true))
  }, [task.project])

  if (isTuning) {
    return (
      <div className="task">
        <DispatcherSettingsForm
          catalog={catalog}
          onSaved={saved => {
            setCatalog(saved)
            setIsTuning(false)
          }}
          onCancel={() => setIsTuning(false)}
        />
      </div>
    )
  }

  if (task.opening !== null) {
    return (
      <div className="task">
        <h1>Сесію запущено</h1>
        <p className="muted">
          Відкрию її, щойно вона вийде на зв’язок. Якщо цього довго немає, підключи її в терміналі:{' '}
          <span className="mono">claude attach {task.opening}</span>
        </p>
        <div className="task-row">
          <button type="button" className="action" onClick={() => changeTask({ opening: null })}>
            Нова задача
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="task">
      <div className="task-head">
        <h1>Що робимо?</h1>
        <button type="button" className="action" onClick={() => setIsTuning(true)}>
          <Icon name="sliders" />
          Проєкти
        </button>
      </div>
      {isEditing ? (
        <EditForm task={task} projects={catalog.projects} focusRequest={focusRequest} />
      ) : (
        <p className="task-quote">
          {task.text}
          {task.attachments.length > 0 && <span className="muted small"> · вкладень: {task.attachments.length}</span>}
        </p>
      )}
      {hasCatalogFailed && <p className="small text-fail">Не вдалося прочитати список проєктів</p>}
      {task.error !== null && <p className="small text-fail">{task.error}</p>}
      {task.phase === 'question' && (
        <>
          <Question key={task.taskId} task={task} />
          <div className="task-row end">
            <button type="button" className="ghost task-link small" onClick={planByHand}>
              Вибрати самому
            </button>
            <button type="button" className="action" onClick={() => changeTask({ phase: 'edit' })}>
              Змінити запит
            </button>
          </div>
        </>
      )}
      {task.phase === 'plan' && <Plan key={task.taskId} task={task} projects={catalog.projects} />}
      {task.phase === 'plan' && task.cards.some(card => card.status === 'started') && (
        <button type="button" className="ghost task-link small" onClick={() => changeTask(emptyTask())}>
          Почати нову задачу
        </button>
      )}
    </div>
  )
}
