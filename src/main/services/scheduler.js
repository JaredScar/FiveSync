import cron from 'node-cron'
import { getServers, getServer, getSchedule, markScheduleRan } from './db'
import { runSyncJob, getActiveJob } from './syncEngine'
import { isScheduleDue } from './scheduleTime'
import { syncOsTask, removeOsTask } from './windowsTasks'
import { notifyDesktop } from './desktopNotify'

const scheduledTasks = new Map()
let getMainWindowFn = null

const DAY_MAP = {
  sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6
}

export function initScheduler(getWindowFn) {
  getMainWindowFn = getWindowFn
  refreshAllSchedules()
}

export function refreshAllSchedules() {
  const servers = getServers()
  for (const server of servers) {
    refreshServerSchedule(server.id)
  }
}

export function refreshServerSchedule(serverId) {
  if (scheduledTasks.has(serverId)) {
    scheduledTasks.get(serverId).destroy()
    scheduledTasks.delete(serverId)
  }

  const schedule = getSchedule(serverId)
  syncOsTask(serverId, schedule).catch((err) => {
    console.error(`Failed to update Windows task for server ${serverId}:`, err.message)
  })
  if (!schedule || !schedule.enabled) return

  const cronExpr = buildCronExpression(schedule)
  if (!cronExpr) return

  try {
    const task = cron.schedule(cronExpr, () => {
      runScheduledSync(serverId)
    })
    scheduledTasks.set(serverId, task)
  } catch (e) {
    console.error(`Failed to schedule server ${serverId}:`, e.message)
  }
}

export async function runDueSyncs() {
  for (const server of getServers()) {
    const schedule = getSchedule(server.id)
    if (!isScheduleDue(schedule)) continue
    await runScheduledSync(server.id)
  }
}

export async function runScheduledSync(serverId) {
  if (getActiveJob(serverId)) return { status: 'skipped' }
  const server = getServer(serverId)
  const name = server?.name || `Server ${serverId}`
  // Record the slot before the download so a second trigger (cron + catch-up,
  // or a Windows task while the app is already open) does not start another job.
  markScheduleRan(serverId)
  notifyRenderer({ type: 'sync-started', serverId })
  notifyRenderer({ type: 'sync-progress', serverId, progress: 0 })
  try {
    const result = await runSyncJob(
      serverId,
      (pct) => notifyRenderer({ type: 'sync-progress', serverId, progress: pct }),
      (line) => notifyRenderer({ type: 'sync-log', serverId, line })
    )
    notifyRenderer({ type: 'sync-complete', serverId, result })
    if (result?.status === 'players_online') {
      notifyDesktop('FiveSync', `${name}: ${result.message}`)
    } else if (result?.status === 'success') {
      const build = String(result.build || '').split('-')[0]
      const launchFailed = Boolean(result.restart?.attempted) && result.restart.running === false
      if (launchFailed) {
        const backup = result.backupDir ? ` Backup: ${result.backupDir}` : ''
        notifyDesktop('FiveSync', `${name} updated to build ${build}, but the server did not come back.${backup}`)
      } else {
        notifyDesktop('FiveSync', `${name} updated to build ${build}.`)
      }
    }
    return result
  } catch (err) {
    if (/already running/i.test(err.message || '')) return { status: 'skipped' }
    notifyRenderer({ type: 'sync-error', serverId, error: err.message })
    notifyDesktop('FiveSync update failed', `${name}: ${err.message}`)
    return { status: 'error', error: err.message }
  }
}

function buildCronExpression(schedule) {
  const [hour, minute] = (schedule.update_time || '03:00').split(':').map(Number)
  const type = schedule.schedule_type

  if (type === 'daily') {
    return `${minute} ${hour} * * *`
  }

  if (type === 'weekly') {
    let days
    try {
      days = typeof schedule.days === 'string' ? JSON.parse(schedule.days) : schedule.days
    } catch {
      days = ['mon', 'wed', 'fri']
    }
    if (!days || days.length === 0) return null
    const dayNums = days.map((d) => DAY_MAP[d.toLowerCase()]).filter((n) => n !== undefined)
    if (dayNums.length === 0) return null
    return `${minute} ${hour} * * ${dayNums.join(',')}`
  }

  if (type === 'monthly') {
    return `${minute} ${hour} 1 * *`
  }

  return null
}

function notifyRenderer(payload) {
  const win = getMainWindowFn && getMainWindowFn()
  if (!win || win.isDestroyed()) return
  const { serverId } = payload
  if (payload.type === 'sync-progress') {
    win.webContents.send('sync-progress', { serverId, progress: payload.progress })
  } else if (payload.type === 'sync-log') {
    win.webContents.send('sync-log', { serverId, line: payload.line })
  } else if (payload.type === 'sync-complete') {
    win.webContents.send('sync-complete', { serverId, result: payload.result })
  } else if (payload.type === 'sync-error') {
    win.webContents.send('sync-error', { serverId, error: payload.error })
  }
  win.webContents.send('scheduler-event', payload)
}

export function stopAllSchedules() {
  for (const task of scheduledTasks.values()) {
    task.destroy()
  }
  scheduledTasks.clear()
}

export { removeOsTask }
