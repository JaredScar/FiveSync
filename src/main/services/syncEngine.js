import { app } from 'electron'
import { join, relative, sep } from 'path'
import { createWriteStream, mkdirSync, existsSync, rmSync, cpSync } from 'fs'
import { execFile } from 'child_process'
import { createRequire } from 'module'
import axios from 'axios'
import { getServer, getSchedule, updateServer, addUpdateHistory } from './db'
import { pruneArchives, pruneOldestDirs } from './cacheMaintenance'
import { resolveTargetBuild, parseBuildNumber, getBuildById, archiveFileName } from './connector'
import { expectedServerBinary, findServerBinary, findTarArchive } from './artifactLayout'
import { writeMarkerBuild } from './serverStatus'
import { stopServerProcessForUpdate, startServerCommand, isServerProcessRunning } from './processControl'
import { Buffer } from 'buffer'

// Load 7zip-bin at runtime via createRequire so that Node resolves the package
// from node_modules using the package's own __dirname — not the bundle output dir.
// A static `import { path7za } from '7zip-bin'` causes rollup to inline the module,
// replacing __dirname with the bundle path and producing a broken binary path.
const _require = createRequire(import.meta.url)
const { path7za } = _require('7zip-bin')

const activeJobs = new Map()

export function getActiveJob(serverId) {
  return activeJobs.get(serverId) || null
}

export function cancelJob(serverId) {
  const job = activeJobs.get(serverId)
  if (job) {
    job.cancelled = true
    activeJobs.delete(serverId)
  }
}

// ---------------------------------------------------------------------------
// extractArchive — uses the bundled 7za binary to extract a .7z to outputDir
// ---------------------------------------------------------------------------
function extractArchive(archivePath, outputDir) {
  return new Promise((resolve, reject) => {
    // -y = yes to all prompts, -bsp0 = suppress progress spam
    const child = execFile(
      path7za,
      ['x', archivePath, `-o${outputDir}`, '-y', '-bsp0'],
      { maxBuffer: 50 * 1024 * 1024 }
    )
    let stderr = ''
    child.stderr?.on('data', (d) => { stderr += d })
    child.on('close', (code) => {
      if (code === 0) resolve()
      else reject(new Error(`7zip exited with code ${code}: ${stderr.trim()}`))
    })
    child.on('error', reject)
  })
}

// ---------------------------------------------------------------------------
// copyDir — recursively copy src → dest, overwriting existing files
// ---------------------------------------------------------------------------
function copyDir(src, dest) {
  cpSync(src, dest, {
    recursive: true,
    force: true,
    errorOnExist: false,
    // Keep existing behavior: attempt to overwrite everything.
    // Locked files (e.g. FXServer.exe while the server is running) are handled
    // by the surrounding try/catch in the caller.
  })
}

export async function runSyncJob(serverId, onProgress, onLog, options = {}) {
  if (activeJobs.has(serverId)) {
    throw new Error('A sync job is already running for this server')
  }

  const job = { cancelled: false, serverId, startedAt: Date.now() }
  activeJobs.set(serverId, job)

  const log = (msg) => {
    const line = `[${new Date().toLocaleTimeString()}] ${msg}`
    if (onLog) onLog(line)
  }

  try {
    const server = getServer(serverId)
    if (!server) throw new Error('Server not found')
    if (!server.path) throw new Error('Server path is not configured')

    const schedule = getSchedule(serverId)
    log(`Starting sync for "${server.name}" (mode: ${server.update_mode || 'latest'}, channel: ${server.artifact_channel || 'latest'})...`)
    onProgress && onProgress(5)

    // When a specific targetBuild is supplied (rollback), look it up directly instead
    // of calling resolveTargetBuild which would just return the latest/pinned build.
    let targetBuild, mode
    if (options.targetBuild) {
      const found = await getBuildById(options.targetBuild, server.platform)
      if (!found)
        throw new Error(
          `Rollback target "${options.targetBuild}" was not found on the remote feed. ` +
          `It may have been purged. Try selecting a more recent build.`
        )
      targetBuild = found
      mode = 'rollback'
    } else {
      const resolved = await resolveTargetBuild(server)
      targetBuild = resolved.build
      mode = resolved.mode
    }
    if (job.cancelled) return { status: 'cancelled' }

    log(`Target build resolved: ${targetBuild.buildId} [${mode}]`)
    onProgress && onProgress(10)

    const currentBuildNum = parseBuildNumber(server.current_build)
    const targetBuildNum = parseBuildNumber(targetBuild.buildId)

    const sameBuild = currentBuildNum !== null && currentBuildNum === targetBuildNum
    const aheadOfTarget = currentBuildNum !== null && currentBuildNum > targetBuildNum
    const alreadyThere =
      !options.force &&
      (mode === 'latest' ? sameBuild || aheadOfTarget : sameBuild)
    if (alreadyThere) {
      log(mode === 'latest' ? 'Server is already up to date.' : `Server is already on the ${mode} build.`)
      onProgress && onProgress(100)
      activeJobs.delete(serverId)
      return { status: 'up_to_date', build: server.current_build }
    }

    log(`Update: ${server.current_build || 'none'} → ${targetBuild.buildId}${mode === 'pinned' ? ' (pinned)' : ''}`)
    onProgress && onProgress(15)

    // -----------------------------------------------------------------------
    // Step 1: Download the artifact archive
    // -----------------------------------------------------------------------
    const userDataPath = app.getPath('userData')
    const cacheDir = join(userDataPath, 'cache', String(serverId))
    const stagingDir = join(userDataPath, 'staging', String(serverId))
    mkdirSync(cacheDir, { recursive: true })
    mkdirSync(stagingDir, { recursive: true })

    const downloadUrl = targetBuild.downloadUrl
    const archivePath = join(cacheDir, archiveFileName(targetBuild))

    if (existsSync(archivePath)) {
      log(`Using cached archive: ${archivePath}`)
      onProgress && onProgress(55)
    } else {
      log(`Downloading from: ${downloadUrl}`)
      onProgress && onProgress(20)

      const response = await axios.get(downloadUrl, {
        responseType: 'stream',
        timeout: 600000,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
          ...buildAuthHeaders(server)
        }
      })

      const totalLength = parseInt(response.headers['content-length'] || '0', 10)
      let downloaded = 0

      await new Promise((resolve, reject) => {
        const writer = createWriteStream(archivePath)
        response.data.on('data', (chunk) => {
          downloaded += chunk.length
          if (totalLength > 0) {
            const pct = 20 + Math.floor((downloaded / totalLength) * 35)
            onProgress && onProgress(pct)
          }
          if (job.cancelled) {
            writer.close()
            reject(new Error('Job cancelled'))
          }
        })
        response.data.pipe(writer)
        writer.on('finish', resolve)
        writer.on('error', reject)
      })

      log(`Download complete (${(downloaded / 1024 / 1024).toFixed(1)} MB).`)
    }

    if (job.cancelled) return { status: 'cancelled' }

    // -----------------------------------------------------------------------
    // Step 2: Extract the archive to a staging directory
    // -----------------------------------------------------------------------
    log('Extracting archive…')
    onProgress && onProgress(60)

    // Wipe the staging dir so we start fresh
    rmSync(stagingDir, { recursive: true, force: true })
    mkdirSync(stagingDir, { recursive: true })

    await extractArchive(archivePath, stagingDir)
    log('Extraction complete.')
    onProgress && onProgress(80)

    if (job.cancelled) return { status: 'cancelled' }

    let binary = findServerBinary(stagingDir, server.platform)
    if (!binary) {
      const tar = findTarArchive(stagingDir)
      if (tar) {
        log('Unpacking inner tar…')
        await extractArchive(tar, stagingDir)
        rmSync(tar, { force: true })
        binary = findServerBinary(stagingDir, server.platform)
      }
    }
    if (!binary) {
      throw new Error(
        `The archive does not contain ${expectedServerBinary(server.platform)}. The running server was left alone.`
      )
    }
    log(`Archive contains ${expectedServerBinary(server.platform)}.`)

    // -----------------------------------------------------------------------
    // Step 3: Stop configured server process, then copy extracted files
    // -----------------------------------------------------------------------
    await stopServerProcessForUpdate(server, log)
    onProgress && onProgress(82)

    let backupDir = null
    if (schedule?.backup_before_update) {
      backupDir = backupServerFolder(server, log)
      log(`Backup saved to ${backupDir}`)
    }

    log(`Applying update to server directory: ${server.path}`)
    onProgress && onProgress(85)

    const maxCopyAttempts = 3
    for (let attempt = 1; attempt <= maxCopyAttempts; attempt++) {
      try {
        copyDir(stagingDir, server.path)
        break
      } catch (copyErr) {
        const code = copyErr && copyErr.code
        const locked = code === 'EPERM' || code === 'EBUSY' || /EPERM|EBUSY|operation not permitted/i.test(copyErr.message || '')
        if (!locked || attempt === maxCopyAttempts) {
          const hint = locked
            ? ' A file is still locked — stop all FXServer/server processes for this folder, then Sync again.'
            : ''
          log(`Error: could not replace some files: ${copyErr.message}${hint}`)
          throw copyErr
        }
        log(
          `File locked during copy (${copyErr.message}). Re-stopping server processes and retrying (${attempt}/${maxCopyAttempts})…`
        )
        await stopServerProcessForUpdate(server, log)
        await new Promise((r) => setTimeout(r, 2000 * attempt))
      }
    }

    // -----------------------------------------------------------------------
    // Step 4: Persist the new build number and record history
    // -----------------------------------------------------------------------
    const previousBuild = server.current_build
    updateServer(serverId, { current_build: targetBuild.buildId })
    writeMarkerBuild(server.path, targetBuild.buildId)

    const durationMs = Date.now() - job.startedAt
    addUpdateHistory(serverId, {
      version: targetBuild.buildId,
      previous_version: previousBuild,
      finished_at: new Date().toISOString(),
      duration_ms: durationMs,
      status: 'success'
    })

    log(`✓ Update complete! Server is now on build ${targetBuild.buildId.split('-')[0]}.`)

    const removed = pruneArchives(cacheDir, 2)
    if (removed.length) log(`Removed ${removed.length} old cached archive${removed.length === 1 ? '' : 's'}.`)

    let restart = { started: false, running: false, attempted: false }
    if (schedule?.auto_restart) {
      restart = { ...startServerCommand(getServer(serverId) || server), running: false, attempted: true }
      if (restart.started) {
        log(`Started server launcher: ${restart.path || 'configured command'} (spawn PID ${restart.pid ?? '—'}).`)
        log('Waiting to confirm the server process is running…')
        await new Promise((r) => setTimeout(r, 5000))
        restart.running = isServerProcessRunning(getServer(serverId) || server)
        if (restart.running) {
          log('Server process is running.')
        } else {
          log('Launch failed: the server process is not running after launch.')
          if (backupDir) log(`A backup of the previous files is at ${backupDir}`)
        }
      } else if (restart.error) {
        log(`Launch failed: ${restart.error}`)
        if (backupDir) log(`A backup of the previous files is at ${backupDir}`)
      } else if (restart.message) {
        log(`Launch failed: ${restart.message}`)
        if (backupDir) log(`A backup of the previous files is at ${backupDir}`)
      }
    } else {
      log('Auto-restart is off — left the server stopped.')
    }

    onProgress && onProgress(100)
    activeJobs.delete(serverId)

    return {
      status: 'success',
      build: targetBuild.buildId,
      previousBuild,
      restart,
      backupDir
    }
  } catch (err) {
    const server = getServer(serverId)
    const durationMs = Date.now() - (job.startedAt || Date.now())

    if (!job.cancelled) {
      addUpdateHistory(serverId, {
        version: 'failed',
        previous_version: server?.current_build,
        finished_at: new Date().toISOString(),
        duration_ms: durationMs,
        status: 'failed',
        error: err.message
      })
    }

    log(`✗ Error: ${err.message}`)
    activeJobs.delete(serverId)
    throw err
  }
}

function backupServerFolder(server, log) {
  const root = join(app.getPath('userData'), 'backups', String(server.id))
  mkdirSync(root, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const build = parseBuildNumber(server.current_build) || 'unknown'
  const dest = join(root, `${stamp}-build-${build}`)
  log('Backing up the server folder (skipping cache/)…')
  cpSync(server.path, dest, {
    recursive: true,
    force: true,
    filter: (src) => {
      const rel = relative(server.path, src)
      return rel !== 'cache' && !rel.startsWith(`cache${sep}`)
    }
  })
  pruneOldestDirs(root, 2)
  return dest
}

function buildAuthHeaders(server) {
  const headers = {}
  if (server.auth_type === 'bearer' && server.auth_token) {
    headers['Authorization'] = `Bearer ${server.auth_token}`
  } else if (server.auth_type === 'basic' && server.auth_user && server.auth_pass) {
    const encoded = Buffer.from(`${server.auth_user}:${server.auth_pass}`).toString('base64')
    headers['Authorization'] = `Basic ${encoded}`
  } else if (server.auth_type === 'custom' && server.auth_header_name && server.auth_header_value) {
    headers[server.auth_header_name] = server.auth_header_value
  }
  return headers
}
