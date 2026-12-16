import { app, BrowserWindow, shell, Tray, Menu, nativeImage } from 'electron'
import { Buffer } from 'buffer'
import { existsSync } from 'fs'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import { initDb } from './services/db'
import { registerIpcHandlers } from './services/ipc'
import { initScheduler, runDueSyncs } from './services/scheduler'
import { initAutoUpdater, startAppUpdateChecks } from './services/autoUpdater'

let mainWindow
let tray = null
let quitting = false
let toldAboutTray = false

// Stable id so Windows keeps this notification icon instead of treating every
// launch as a brand-new (and often hidden) icon. Unsigned builds may ignore it.
const TRAY_ID = 'c4e8a1f2-9b37-4d65-8e0a-6f1c2b9d4a70'

function solidIcon(size) {
  const buffer = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4
      const edge = x === 0 || y === 0 || x === size - 1 || y === size - 1
      buffer[i] = edge ? 20 : 94
      buffer[i + 1] = edge ? 120 : 197
      buffer[i + 2] = edge ? 12 : 34
      buffer[i + 3] = 255
    }
  }
  return nativeImage.createFromBitmap(buffer, { width: size, height: size })
}

function iconFromFile(size) {
  const candidates = [
    join(process.resourcesPath || '', 'tray.png'),
    join(__dirname, '../../resources/tray.png')
  ]
  for (const file of candidates) {
    if (!file || !existsSync(file)) continue
    const image = nativeImage.createFromPath(file)
    if (!image.isEmpty()) return image.resize({ width: size, height: size })
  }
  return solidIcon(size)
}

function openedAtLogin() {
  if (process.argv.includes('--hidden')) return true
  try {
    return app.getLoginItemSettings().wasOpenedAtLogin === true
  } catch {
    return false
  }
}

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow()
    return
  }
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

function createTray() {
  if (tray) return
  const menu = Menu.buildFromTemplate([
    { label: 'Show FiveSync', click: () => showMainWindow() },
    { type: 'separator' },
    {
      label: 'Quit',
      click: () => {
        quitting = true
        app.quit()
      }
    }
  ])
  const attach = (icon, guid) => {
    tray = guid ? new Tray(icon, guid) : new Tray(icon)
    tray.setToolTip('FiveSync — running in the background')
    tray.setContextMenu(menu)
    tray.on('click', () => showMainWindow())
    tray.on('double-click', () => showMainWindow())
  }
  try {
    attach(iconFromFile(16), TRAY_ID)
  } catch (err) {
    console.error('Could not create the tray icon:', err.message)
    tray = null
    try {
      attach(solidIcon(16))
    } catch (err2) {
      console.error('Could not create the fallback tray icon:', err2.message)
      tray = null
    }
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1100,
    height: 700,
    minWidth: 900,
    minHeight: 600,
    show: false,
    frame: true,
    icon: iconFromFile(32),
    backgroundColor: '#0c0c0c',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  mainWindow.on('close', (event) => {
    if (quitting) return
    event.preventDefault()
    if (!tray) createTray()
    if (tray) {
      mainWindow.hide()
      if (!toldAboutTray && process.platform === 'win32') {
        toldAboutTray = true
        try {
          tray.displayBalloon({
            title: 'FiveSync is still running',
            content: 'The icon is in the notification area by the clock. Click the ^ arrow if you do not see it. Use Quit on that icon to exit.',
            iconType: 'info'
          })
        } catch {
          // Balloon tips are Windows-only.
        }
      }
      return
    }
    // No notification icon: keep the taskbar button so the app is still visible.
    mainWindow.minimize()
  })

  mainWindow.on('ready-to-show', () => {
    if (openedAtLogin() && tray) {
      try {
        tray?.displayBalloon({
          title: 'FiveSync is running',
          content: 'Started with Windows and kept in the tray. Scheduled updates will keep running.',
          iconType: 'info'
        })
      } catch {
        // Balloon tips are Windows-only.
      }
    } else {
      mainWindow.show()
    }
    startAppUpdateChecks()
    // Runs a schedule whose time passed while FiveSync was closed.
    runDueSyncs().catch((err) => console.error('Catch-up sync failed:', err.message))
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url)
    return { action: 'deny' }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

const hasLock = !app.isPackaged || app.requestSingleInstanceLock()
if (!hasLock) {
  app.quit()
} else {
  if (app.isPackaged) {
    app.on('second-instance', () => {
      showMainWindow()
      runDueSyncs().catch((err) => console.error('Scheduled launch failed:', err.message))
    })
  }

app.whenReady().then(() => {
  electronApp.setAppUserModelId('com.fivesync.app')

  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  initDb()
  registerIpcHandlers()
  initScheduler(() => mainWindow)
  initAutoUpdater(() => mainWindow)
  createTray()
  createWindow()

  app.on('activate', () => {
    showMainWindow()
  })
})

app.on('before-quit', () => {
  quitting = true
  if (tray) {
    tray.destroy()
    tray = null
  }
})

app.on('window-all-closed', () => {
  if (!tray) app.quit()
})
}
