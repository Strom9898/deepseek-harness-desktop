import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { dirname, join } from 'node:path'
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  session,
  shell,
  WebContentsView,
} from 'electron'

const require = createRequire(import.meta.url)
const moduleDirectory = dirname(fileURLToPath(import.meta.url))
const applicationRoot = app.getAppPath()
const toolbarHeight = 58

let mainWindow
let harnessView
let harnessProcess
let restartSequence = 0
let intentionalStop = false
let currentPort

const state = {
  status: 'starting',
  message: '正在准备 Harness 运行时',
  workspace: '',
  url: null,
  logFile: '',
  version: app.getVersion(),
}

function paths() {
  const dataRoot = join(app.getPath('userData'), 'harness')
  const logRoot = join(app.getPath('logs'), 'harness')
  return {
    dataRoot,
    logRoot,
    logFile: join(logRoot, 'desktop.log'),
    settingsFile: join(app.getPath('userData'), 'desktop-settings.json'),
  }
}

function ensureDirectories() {
  const { dataRoot, logRoot } = paths()
  mkdirSync(dataRoot, { recursive: true })
  mkdirSync(logRoot, { recursive: true })
}

function log(line) {
  ensureDirectories()
  const formatted = `[${new Date().toISOString()}] ${line}\n`
  appendFileSync(paths().logFile, formatted, 'utf8')
}

function readSettings() {
  const { settingsFile } = paths()
  if (!existsSync(settingsFile)) return {}
  try {
    return JSON.parse(readFileSync(settingsFile, 'utf8'))
  } catch (error) {
    log(`Ignoring invalid settings: ${error instanceof Error ? error.message : String(error)}`)
    return {}
  }
}

function saveSettings(settings) {
  ensureDirectories()
  writeFileSync(paths().settingsFile, `${JSON.stringify(settings, null, 2)}\n`, 'utf8')
}

function updateState(patch) {
  Object.assign(state, patch, { logFile: paths().logFile })
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('harness:state', { ...state })
  }
}

function resizeHarnessView() {
  if (!mainWindow || !harnessView) return
  const [width, height] = mainWindow.getContentSize()
  harnessView.setBounds({
    x: 0,
    y: toolbarHeight,
    width: Math.max(0, width),
    height: Math.max(0, height - toolbarHeight),
  })
}

function setHarnessVisible(visible) {
  harnessView?.setVisible(visible)
}

async function findFreePort() {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (!address || typeof address === 'string') {
        server.close()
        reject(new Error('无法获取本地端口'))
        return
      }
      const { port } = address
      server.close((error) => error ? reject(error) : resolve(port))
    })
  })
}

function resolveHarnessEntry() {
  const manifest = require.resolve('@deepseek-ai/dsh/package.json', { paths: [applicationRoot] })
  return join(dirname(manifest), 'lib', 'bin.js')
}

async function waitForHarness(url, process, sequence) {
  const deadline = Date.now() + 90_000
  while (Date.now() < deadline) {
    if (sequence !== restartSequence) throw new Error('启动已被新的请求替代')
    if (process.exitCode !== null) throw new Error(`Harness 已退出，代码 ${process.exitCode}`)
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1_200) })
      if (response.ok) return
    } catch {
      // The port is not ready yet. Retry until the explicit startup deadline.
    }
    await new Promise((resolve) => setTimeout(resolve, 450))
  }
  throw new Error('Harness 启动超时，请查看日志')
}

async function stopHarness() {
  const childProcess = harnessProcess
  harnessProcess = undefined
  if (!childProcess || childProcess.exitCode !== null) return

  intentionalStop = true
  if (process.platform === 'win32') {
    await new Promise((resolve) => {
      const killer = spawn('taskkill', ['/pid', String(childProcess.pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore',
      })
      killer.once('exit', resolve)
      killer.once('error', resolve)
    })
  } else {
    childProcess.kill('SIGTERM')
  }
  intentionalStop = false
}

async function startHarness(workspace = state.workspace) {
  const sequence = ++restartSequence
  await stopHarness()
  setHarnessVisible(false)

  const selectedWorkspace = workspace || app.getPath('documents')
  if (!existsSync(selectedWorkspace)) {
    throw new Error(`工作区不存在：${selectedWorkspace}`)
  }

  const port = await findFreePort()
  currentPort = port
  const url = `http://127.0.0.1:${port}`
  const { dataRoot, logFile } = paths()
  const entry = resolveHarnessEntry()
  const desktopPatch = join(applicationRoot, 'config', 'desktop.patch.yml')

  updateState({
    status: 'starting',
    message: '正在启动本地 Harness 服务',
    workspace: selectedWorkspace,
    url,
  })

  log(`Starting Harness ${entry} on ${url}; workspace=${selectedWorkspace}`)
  const child = spawn(process.execPath, [
    '--expose-internals',
    entry,
    '--profile', 'web',
    '--patch', desktopPatch,
    '--host', '127.0.0.1',
    '--port', String(port),
  ], {
    cwd: selectedWorkspace,
    env: {
      ...process.env,
      DSH_HOME: dataRoot,
      ELECTRON_RUN_AS_NODE: '1',
      FORCE_COLOR: '0',
    },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  harnessProcess = child

  child.stdout.on('data', (chunk) => log(`[Harness] ${String(chunk).trimEnd()}`))
  child.stderr.on('data', (chunk) => log(`[Harness:error] ${String(chunk).trimEnd()}`))
  child.once('error', (error) => {
    log(`Harness process error: ${error.message}`)
    updateState({ status: 'error', message: error.message })
    setHarnessVisible(false)
  })
  child.once('exit', (code, signal) => {
    log(`Harness exited code=${code} signal=${signal}`)
    if (!intentionalStop && sequence === restartSequence) {
      updateState({ status: 'error', message: `Harness 意外退出（${code ?? signal ?? 'unknown'}）` })
      setHarnessVisible(false)
    }
  })

  try {
    await waitForHarness(url, child, sequence)
    if (sequence !== restartSequence) return
    await harnessView.webContents.loadURL(url)
    if (sequence !== restartSequence) return
    setHarnessVisible(true)
    updateState({ status: 'ready', message: 'Harness 已就绪', workspace: selectedWorkspace, url })
    saveSettings({ workspace: selectedWorkspace })
    log(`Harness ready at ${url}; log=${logFile}`)
    await captureDiagnostics()
  } catch (error) {
    if (sequence !== restartSequence) return
    const message = error instanceof Error ? error.message : String(error)
    log(`Harness startup failed: ${message}`)
    updateState({ status: 'error', message })
    setHarnessVisible(false)
  }
}

async function captureDiagnostics() {
  const captureRoot = process.env.DSH_DESKTOP_CAPTURE_DIR
  if (!captureRoot || !mainWindow || !harnessView) return
  mkdirSync(captureRoot, { recursive: true })
  await new Promise((resolve) => setTimeout(resolve, 2_300))
  const [chromeImage, harnessImage] = await Promise.all([
    mainWindow.webContents.capturePage(),
    harnessView.webContents.capturePage(),
  ])
  writeFileSync(join(captureRoot, 'desktop-chrome.png'), chromeImage.toPNG())
  writeFileSync(join(captureRoot, 'harness-view.png'), harnessImage.toPNG())
  log(`Diagnostic captures written to ${captureRoot}`)
}

async function chooseWorkspace() {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: '选择 Harness 工作区',
    defaultPath: state.workspace || app.getPath('documents'),
    properties: ['openDirectory', 'createDirectory'],
    buttonLabel: '使用此工作区',
  })
  if (result.canceled || result.filePaths.length === 0) return { changed: false }
  const workspace = result.filePaths[0]
  await startHarness(workspace)
  return { changed: true, workspace }
}

function createMenu() {
  const template = [
    {
      label: '文件',
      submenu: [
        { label: '选择工作区…', accelerator: 'CmdOrCtrl+O', click: () => void chooseWorkspace() },
        { label: '重新启动 Harness', accelerator: 'CmdOrCtrl+R', click: () => void startHarness() },
        { type: 'separator' },
        { label: '打开 Harness 数据目录', click: () => void shell.openPath(paths().dataRoot) },
        { label: '打开日志目录', click: () => void shell.openPath(paths().logRoot) },
        { type: 'separator' },
        { role: process.platform === 'darwin' ? 'close' : 'quit', label: process.platform === 'darwin' ? '关闭窗口' : '退出' },
      ],
    },
    {
      label: '编辑',
      submenu: [
        { role: 'undo', label: '撤销' },
        { role: 'redo', label: '重做' },
        { type: 'separator' },
        { role: 'cut', label: '剪切' },
        { role: 'copy', label: '复制' },
        { role: 'paste', label: '粘贴' },
        { role: 'selectAll', label: '全选' },
      ],
    },
    {
      label: '视图',
      submenu: [
        { role: 'reload', label: '刷新桌面壳' },
        { role: 'toggleDevTools', label: '开发者工具' },
        { type: 'separator' },
        { role: 'resetZoom', label: '实际大小' },
        { role: 'zoomIn', label: '放大' },
        { role: 'zoomOut', label: '缩小' },
        { role: 'togglefullscreen', label: '全屏' },
      ],
    },
    {
      label: '帮助',
      submenu: [
        { label: 'DeepSeek Harness 官网', click: () => void shell.openExternal('https://www.deepseek.com/harness/') },
        { label: '开源仓库', click: () => void shell.openExternal('https://github.com/deepseek-ai/deepseek-harness') },
        { type: 'separator' },
        {
          label: '关于',
          click: () => void dialog.showMessageBox(mainWindow, {
            type: 'info',
            title: 'DeepSeek Harness Desktop',
            message: 'DeepSeek Harness Desktop',
            detail: `桌面壳版本 ${app.getVersion()}\nHarness runtime: @deepseek-ai/dsh\n\n本项目使用官方 MIT 许可的 Harness 运行时。`,
          }),
        },
      ],
    },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 980,
    minHeight: 680,
    show: false,
    backgroundColor: '#090b0e',
    title: 'DeepSeek Harness Desktop',
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#0b0e12',
      symbolColor: '#aeb7c2',
      height: toolbarHeight,
    },
    webPreferences: {
      preload: join(moduleDirectory, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  harnessView = new WebContentsView({
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })
  harnessView.setBackgroundColor('#0c0e12')
  harnessView.setVisible(false)
  mainWindow.contentView.addChildView(harnessView)

  harnessView.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  harnessView.webContents.on('will-navigate', (event, url) => {
    const allowed = currentPort && url.startsWith(`http://127.0.0.1:${currentPort}`)
    if (!allowed) {
      event.preventDefault()
      if (/^https?:\/\//.test(url)) void shell.openExternal(url)
    }
  })

  mainWindow.on('resize', resizeHarnessView)
  mainWindow.on('maximize', resizeHarnessView)
  mainWindow.on('unmaximize', resizeHarnessView)
  mainWindow.once('ready-to-show', () => {
    resizeHarnessView()
    mainWindow.show()
  })
  mainWindow.on('closed', () => {
    mainWindow = undefined
    harnessView = undefined
  })

  void mainWindow.loadFile(join(applicationRoot, 'renderer', 'index.html'))
}

function registerIpc() {
  ipcMain.handle('harness:get-state', () => ({ ...state }))
  ipcMain.handle('harness:choose-workspace', () => chooseWorkspace())
  ipcMain.handle('harness:restart', async () => {
    await startHarness()
    return { ...state }
  })
  ipcMain.handle('harness:open-data-directory', () => shell.openPath(paths().dataRoot))
  ipcMain.handle('harness:open-log-directory', () => shell.openPath(paths().logRoot))
}

app.whenReady().then(async () => {
  ensureDirectories()
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false))
  registerIpc()
  createMenu()
  createWindow()
  const settings = readSettings()
  state.workspace = typeof settings.workspace === 'string' ? settings.workspace : app.getPath('documents')
  await startHarness(state.workspace)
})

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow()
})

app.on('before-quit', () => {
  intentionalStop = true
  if (harnessProcess && harnessProcess.exitCode === null) harnessProcess.kill()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

process.on('uncaughtException', (error) => {
  log(`Uncaught exception: ${error.stack ?? error.message}`)
  updateState({ status: 'error', message: error.message })
})

process.on('unhandledRejection', (reason) => {
  const message = reason instanceof Error ? reason.stack ?? reason.message : String(reason)
  log(`Unhandled rejection: ${message}`)
  updateState({ status: 'error', message: '桌面运行时发生未处理错误' })
})
