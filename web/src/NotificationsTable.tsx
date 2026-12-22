import { useState } from 'react'
import { saveMacAlerts, telegramAction } from './api.ts'
import type { MacAlertsView, MacEvent, NotifyEvent, TelegramView } from './model.ts'

type EventRow = { label: string; mac: MacEvent; telegram: NotifyEvent; hasMinutes?: boolean }

const GROUPS: { title: string; rows: EventRow[] }[] = [
  {
    title: 'Потрібна твоя дія',
    rows: [
      { label: 'Claude ставить питання', mac: 'question', telegram: 'question' },
      { label: 'Claude просить дозвіл', mac: 'permission', telegram: 'permission' },
      { label: 'Хід завершився помилкою', mac: 'turnError', telegram: 'turnError' },
      { label: 'Сесія зникла під час роботи', mac: 'gone', telegram: 'crashed' },
    ],
  },
  {
    title: 'Для відома',
    rows: [
      { label: 'Сесія завершила роботу', mac: 'done', telegram: 'done', hasMinutes: true },
      { label: 'Тести впали', mac: 'testsFailed', telegram: 'testsFailed' },
      { label: 'Тести пройшли', mac: 'testsPassed', telegram: 'testsPassed' },
      { label: 'Ліміт дійшов до 80% і 95%', mac: 'limit', telegram: 'limit' },
    ],
  },
]

const MINUTES = [0, 1, 2, 5, 10, 30]

function MinutesSelect({ label, value, isDisabled, onChange }: { label: string; value: number; isDisabled: boolean; onChange: (minutes: number) => void }) {
  return (
    <select aria-label={label} className="notify-minutes" value={value} disabled={isDisabled} onChange={event => onChange(Number(event.target.value))}>
      {[...new Set([...MINUTES, value])]
        .sort((left, right) => left - right)
        .map(minutes => (
          <option key={minutes} value={minutes}>
            {minutes === 0 ? 'кожен хід' : `довше ${minutes} хв`}
          </option>
        ))}
    </select>
  )
}

type Props = {
  mac: MacAlertsView
  telegram: TelegramView
  onTelegram: (view: TelegramView) => void
}

export function NotificationsTable({ mac, telegram, onTelegram }: Props) {
  const [error, setError] = useState<string | null>(null)
  const isTelegramOff = !telegram.isReady

  const guard = (saving: Promise<unknown>) => {
    setError(null)
    saving.catch(() => setError('Не вдалося зберегти'))
  }
  const saveMac = (changes: Parameters<typeof saveMacAlerts>[0]) => guard(saveMacAlerts(changes))
  const saveTelegram = (changes: object) => guard(telegramAction('settings', changes).then(onTelegram))

  return (
    <section className="dialog-option">
      <table className="notify-table">
        <thead>
          <tr>
            <th scope="col">Про що сповіщати</th>
            <th scope="col">
              <label>
                Mac
                <input type="checkbox" aria-label="Усі сповіщення Mac" checked={mac.enabled} onChange={event => saveMac({ enabled: event.target.checked })} />
              </label>
            </th>
            <th scope="col">
              <label>
                Telegram
                <input
                  type="checkbox"
                  aria-label="Усі сповіщення Telegram"
                  checked={telegram.enabled}
                  disabled={isTelegramOff}
                  onChange={event => saveTelegram({ enabled: event.target.checked })}
                />
              </label>
            </th>
          </tr>
        </thead>
        {GROUPS.map(group => (
          <tbody key={group.title}>
            <tr>
              <th scope="colgroup" colSpan={3} className="notify-group">
                {group.title}
              </th>
            </tr>
            {group.rows.map(row => (
              <tr key={row.mac}>
                <th scope="row">{row.label}</th>
                <td>
                  <input
                    type="checkbox"
                    aria-label={`${row.label}: Mac`}
                    checked={mac.events[row.mac]}
                    disabled={!mac.enabled}
                    onChange={event => saveMac({ events: { [row.mac]: event.target.checked } })}
                  />
                  {row.hasMinutes === true && (
                    <MinutesSelect
                      label="Мінімальна тривалість ходу для Mac"
                      value={mac.doneMinutes}
                      isDisabled={!mac.enabled || !mac.events[row.mac]}
                      onChange={doneMinutes => saveMac({ doneMinutes })}
                    />
                  )}
                </td>
                <td>
                  <input
                    type="checkbox"
                    aria-label={`${row.label}: Telegram`}
                    checked={telegram.events[row.telegram]}
                    disabled={isTelegramOff || !telegram.enabled}
                    onChange={event => saveTelegram({ events: { [row.telegram]: event.target.checked } })}
                  />
                  {row.hasMinutes === true && (
                    <MinutesSelect
                      label="Мінімальна тривалість ходу для Telegram"
                      value={telegram.doneMinutes}
                      isDisabled={isTelegramOff || !telegram.enabled || !telegram.events[row.telegram]}
                      onChange={doneMinutes => saveTelegram({ doneMinutes })}
                    />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
      <p className="small muted">
        Про сесію, яку ти зараз бачиш у панелі, сповіщення Mac не приходить. У Telegram ідуть лише проєкти з увімкненим
        дзвіночком у лівій колонці, а запити й завершення — через 45 секунд, якщо ти ще не відповів.
      </p>
      {!mac.isAppRunning && <p className="small text-ask">Програма для Mac не запущена: без неї сповіщень Mac не буде.</p>}
      {error !== null && <p className="small text-fail">{error}</p>}
    </section>
  )
}
