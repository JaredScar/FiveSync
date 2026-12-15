import { app, BrowserWindow, shell, Tray, Menu, nativeImage } from 'electron'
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

function trayImage() {
  const candidates = [
    join(process.resourcesPath || '', 'tray.png'),
    join(__dirname, '../../resources/tray.png')
  ]
  for (const file of candidates) {
    if (!file || !existsSync(file)) continue
    const image = nativeImage.createFromPath(file)
    if (!image.isEmpty()) return image
  }
  return nativeImage.createFromDataURL(
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAeUlEQVR4nO3WMRKAIAxEUc7Cwbyt54LOGUclIRJ2iy1Skv8qTannUZATedSMSQFY0TAmM+5CZIZdkF3xT8TO+CuCDpAdfyAQ8RtCAFT8QggggAA0APiHSACK3zHFQUIBgB+lFGf5SshwvwfwB2Hu9gJmMFP7IoCl0wGmqt2e4P01tAAAAABJRU5ErkJggg=='
  )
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
  try {
    tray = new Tray(trayImage())
    tray.setToolTip('FiveSync')
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Show FiveSync', click: () => showMainWindow() },
      { type: 'separator' },
      {
        label: 'Quit',
        click: () => {
          quitting = true
          app.quit()
        }
      }
    ]))
    tray.on('double-click', () => showMainWindow())
  } catch (err) {
    console.error('Could not create the tray icon:', err.message)
    tray = null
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
    if (quitting || !tray) return
    event.preventDefault()
    mainWindow.hide()
    if (!toldAboutTray && tray && process.platform === 'win32') {
      toldAboutTray = true
      try {
        tray.displayBalloon({
          title: 'FiveSync',
          content: 'FiveSync is still running in the tray so scheduled updates can continue. Use Quit in the tray menu to exit.',
          iconType: 'info'
        })
      } catch {
        // Balloon tips are Windows-only.
      }
    }
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow.show()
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
