import { app, BrowserWindow, shell } from 'electron'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import { initDb } from './services/db'
import { registerIpcHandlers } from './services/ipc'
import { initScheduler, runDueSyncs } from './services/scheduler'
import { initAutoUpdater, startAppUpdateChecks } from './services/autoUpdater'

let mainWindow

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
      if (mainWindow) {
        if (mainWindow.isMinimized()) mainWindow.restore()
        mainWindow.show()
        mainWindow.focus()
      }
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
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
}
