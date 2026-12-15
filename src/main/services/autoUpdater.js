import { app, ipcMain } from 'electron'
import { autoUpdater } from 'electron-updater'

// Baked into the packaged app via package.json "build.publish", and set again
// here so a packaged build always checks JaredScar/FiveSync.
const FEED = { provider: 'github', owner: 'JaredScar', repo: 'FiveSync' }

// Re-check while the app stays open, so a release ships without a restart first.
const CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000

let getMainWindowFn = null
let updateDownloaded = false
let checksStarted = false
let inFlight = null

export function initAutoUpdater(getWindowFn) {
  getMainWindowFn = getWindowFn

  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true
  // Dev builds are unpackaged, so electron-updater skips checks unless this is set.
  autoUpdater.forceDevUpdateConfig = !app.isPackaged
  autoUpdater.setFeedURL(FEED)

  autoUpdater.on('checking-for-update', () => {
    notify({ type: 'checking-for-update' })
  })

  autoUpdater.on('update-available', (info) => {
    notify({ type: 'update-available', version: info.version })
  })

  autoUpdater.on('update-not-available', () => {
    notify({ type: 'update-not-available' })
  })

  autoUpdater.on('download-progress', (progress) => {
    notify({ type: 'download-progress', percent: Math.round(progress.percent) })
  })

  autoUpdater.on('update-downloaded', (info) => {
    updateDownloaded = true
    notify({ type: 'update-downloaded', version: info.version })
  })

  autoUpdater.on('error', (err) => {
    notify({ type: 'update-error', message: err.message })
  })

  ipcMain.handle('app-update:version', () => app.getVersion())
  ipcMain.handle('app-update:check', () => checkForAppUpdates())

  ipcMain.handle('app-update:download', async () => {
    try {
      await autoUpdater.downloadUpdate()
      return { success: true }
    } catch (err) {
      return { success: false, error: err.message }
    }
  })

  ipcMain.handle('app-update:install', () => {
    autoUpdater.quitAndInstall(false, true)
  })
}

// Called once the window is on screen.
export function startAppUpdateChecks() {
  if (checksStarted) return
  checksStarted = true
  // Let the renderer subscribe to app-update-event before the first result.
  setTimeout(() => { checkForAppUpdates() }, 3000)
  setInterval(() => { checkForAppUpdates() }, CHECK_INTERVAL_MS)
}

export function checkForAppUpdates() {
  if (updateDownloaded) {
    return Promise.resolve({ success: false, skipped: true })
  }
  if (inFlight) return inFlight

  inFlight = autoUpdater.checkForUpdates()
    .then((result) => ({ success: true, updateInfo: result?.updateInfo || null }))
    .catch((err) => ({ success: false, error: err.message }))
    .finally(() => { inFlight = null })

  return inFlight
}

function notify(payload) {
  const win = getMainWindowFn && getMainWindowFn()
  if (win && !win.isDestroyed()) {
    win.webContents.send('app-update-event', payload)
  }
}
