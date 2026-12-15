import { execFile } from 'child_process'
import { app } from 'electron'
import { buildWindowsTaskArgs, windowsTaskName } from './scheduleTime'

function schtasks(args, { quiet = false } = {}) {
  return new Promise((resolve) => {
    execFile('schtasks', args, { windowsHide: true }, (err, _stdout, stderr) => {
      if (err) {
        if (!quiet) console.error(`schtasks ${args[0]} failed:`, stderr || err.message)
        resolve(false)
        return
      }
      resolve(true)
    })
  })
}

/** Keep a Windows scheduled task in step with an enabled server schedule. */
export async function syncOsTask(serverId, schedule) {
  if (process.platform !== 'win32' || !app.isPackaged) return false
  if (!schedule?.enabled) return removeOsTask(serverId)
  const args = buildWindowsTaskArgs(schedule, serverId, app.getPath('exe'))
  if (!args) return removeOsTask(serverId)
  return schtasks(args)
}

export async function removeOsTask(serverId) {
  if (process.platform !== 'win32' || !app.isPackaged) return false
  return schtasks(['/Delete', '/F', '/TN', windowsTaskName(serverId)], { quiet: true })
}
