import { telegramAction } from './api.ts'
import { Icon } from './Icon.tsx'
import { resetLabel } from './limits.ts'
import type { RateLimit, Snapshot } from './model.ts'
import { isLive, isRunning } from './model.ts'

const LIMITS = [
  { kind: 'five_hour', label: 'Ліміт 5 год' },
  { kind: 'seven_day', label: 'Ліміт 7 днів' },
]

function LimitBar({ label, limit, clock }: { label: string; limit: RateLimit | undefined; clock: number }) {
  const percent = limit?.percentUsed ?? null
  const reset = resetLabel(limit?.resetsAt, clock)
  const resets = limit?.resetsAt === undefined ? '' : `Скидання: ${new Date(limit.resetsAt).toLocaleString('uk-UA')}`

  return (
    <div className="limit" title={resets}>
      <div className="limit-head">
        <span>{label}</span>
        <span className="mono">{percent === null ? '—' : `${Math.round(percent)}%`}</span>
      </div>
      <div className="track">
        <div className="fill" style={{ width: `${Math.min(percent ?? 0, 100)}%` }} />
      </div>
      {reset !== null && <div className="limit-reset">{reset}</div>}
    </div>
  )
}

type Props = {
  snapshot: Snapshot
  isConnected: boolean
  onHome: () => void
  onNotifications: () => void
  isSessionsOpen: boolean
  onSessions: () => void
  clock: number
}

export function Header({ snapshot, isConnected, onHome, onNotifications, isSessionsOpen, onSessions, clock }: Props) {
  const live = snapshot.sessions.filter(isLive)
  const count = (statuses: string[]) => live.filter(session => statuses.includes(session.status)).length
  const { enabled, isReady } = snapshot.telegram

  const toggleTelegram = () => {
    if (isReady) {
      void telegramAction('settings', { enabled: !enabled })
    } else {
      onNotifications()
    }
  }

  return (
    <header className="header">
      <button type="button" className="brand ghost" onClick={onHome}>
        Центр керування
      </button>
      <button type="button" className="action narrow-sessions" aria-expanded={isSessionsOpen} onClick={onSessions}>
        Сесії
      </button>
      <div className="counters">
        <div className="counter">
          <span className="mono big">{live.length}</span>
          <span>сесій</span>
        </div>
        <div className="counter">
          <span className="mono big count-work">{live.filter(isRunning).length}</span>
          <span>працюють</span>
        </div>
        <div className="counter">
          <span className="mono big count-ask">{count(['ask', 'fail', 'waiting', 'chat'])}</span>
          <span>чекають на тебе</span>
        </div>
        <div className="counter">
          <span className="mono big count-muted">{count(['idle'])}</span>
          <span>idle</span>
        </div>
      </div>
      <div className="tg">
        <button
          type="button"
          className="tg-toggle"
          aria-pressed={enabled}
          title={isReady ? 'Сповіщення в Telegram' : 'Спершу налаштуй бота'}
          onClick={toggleTelegram}
        >
          <Icon name="send" />
          Telegram
          <span className={`switch ${enabled ? 'on' : ''}`} aria-hidden="true" />
        </button>
        <button type="button" className="tg-toggle" title="Про що сповіщати на Mac і в Telegram" onClick={onNotifications}>
          <Icon name="bell" />
          Сповіщення
        </button>
      </div>
      <div className="limits">
        {LIMITS.map(({ kind, label }) => (
          <LimitBar key={kind} label={label} limit={snapshot.rateLimits.find(limit => limit.kind === kind)} clock={clock} />
        ))}
        {!isConnected && <span className="disconnected">Немає зв’язку з сервісом</span>}
      </div>
    </header>
  )
}
