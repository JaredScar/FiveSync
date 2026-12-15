const DAY_MAP = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 }
const SCHTASKS_DAY = { sun: 'SUN', mon: 'MON', tue: 'TUE', wed: 'WED', thu: 'THU', fri: 'FRI', sat: 'SAT' }

export function parseScheduleDays(days) {
  try {
    const list = typeof days === 'string' ? JSON.parse(days) : days
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

function atTime(date, hour, minute) {
  const next = new Date(date)
  next.setHours(hour, minute, 0, 0)
  return next
}

/**
 * The most recent time this schedule should have fired, or null when it
 * cannot fire. `now` is inclusive: a slot exactly equal to now is due.
 */
export function mostRecentDueAt(schedule, now = new Date()) {
  if (!schedule) return null
  const [hour, minute] = (schedule.update_time || '03:00').split(':').map(Number)
  const type = schedule.schedule_type || 'weekly'

  if (type === 'daily') {
    const due = atTime(now, hour, minute)
    if (due > now) due.setDate(due.getDate() - 1)
    return due
  }

  if (type === 'weekly') {
    const dayNums = new Set(
      parseScheduleDays(schedule.days)
        .map((d) => DAY_MAP[String(d).toLowerCase()])
        .filter((n) => n !== undefined)
    )
    if (dayNums.size === 0) return null
    for (let i = 0; i < 7; i++) {
      const due = atTime(now, hour, minute)
      due.setDate(due.getDate() - i)
      if (due <= now && dayNums.has(due.getDay())) return due
    }
    return null
  }

  if (type === 'monthly') {
    const due = new Date(now.getFullYear(), now.getMonth(), 1, hour, minute, 0, 0)
    if (due > now) due.setMonth(due.getMonth() - 1)
    return due
  }

  return null
}

/** True when an enabled schedule has a slot that has not been recorded as run. */
export function isScheduleDue(schedule, now = new Date(), graceMs = 90 * 1000) {
  if (!schedule?.enabled) return false
  const due = mostRecentDueAt(schedule, new Date(now.getTime() + graceMs))
  if (!due || due > new Date(now.getTime() + graceMs)) return false
  if (!schedule.last_run_at) return true
  return new Date(schedule.last_run_at) < due
}

export function windowsTaskName(serverId) {
  return `FiveSync\\server-${serverId}`
}

/**
 * schtasks arguments that mirror an in-app schedule, or null when the
 * schedule should not have an OS task.
 */
export function buildWindowsTaskArgs(schedule, serverId, exePath) {
  if (!schedule?.enabled || !exePath) return null
  const time = schedule.update_time || '03:00'
  const args = [
    '/Create', '/F',
    '/TN', windowsTaskName(serverId),
    '/TR', `"${exePath}" --scheduled-sync ${serverId}`,
    '/ST', time
  ]
  const type = schedule.schedule_type || 'weekly'
  if (type === 'daily') return [...args, '/SC', 'DAILY']
  if (type === 'monthly') return [...args, '/SC', 'MONTHLY', '/D', '1']
  const days = parseScheduleDays(schedule.days)
    .map((d) => SCHTASKS_DAY[String(d).toLowerCase()])
    .filter(Boolean)
  if (days.length === 0) return null
  return [...args, '/SC', 'WEEKLY', '/D', days.join(',')]
}

export function scheduledServerIdFromArgv(argv) {
  const args = argv || []
  const idx = args.indexOf('--scheduled-sync')
  if (idx === -1) return null
  const id = Number(args[idx + 1])
  return Number.isFinite(id) ? id : null
}
