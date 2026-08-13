const elements = {
  layer: document.querySelector('#startup-layer'),
  title: document.querySelector('#startup-title'),
  message: document.querySelector('#startup-message'),
  progress: document.querySelector('#progress-track'),
  status: document.querySelector('#status'),
  statusLabel: document.querySelector('#status-label'),
  workspace: document.querySelector('#workspace-name'),
  workspaceButton: document.querySelector('#workspace-button'),
  restartButton: document.querySelector('#restart-button'),
  logsButton: document.querySelector('#logs-button'),
  retryButton: document.querySelector('#retry-button'),
  errorLogsButton: document.querySelector('#error-logs-button'),
  errorActions: document.querySelector('#error-actions'),
}

function workspaceName(path) {
  if (!path) return '未选择'
  const normalized = path.replace(/[\\/]+$/, '')
  return normalized.split(/[\\/]/).pop() || path
}

function render(state) {
  elements.workspace.textContent = workspaceName(state.workspace)
  elements.workspace.title = state.workspace || ''
  elements.status.dataset.status = state.status
  elements.statusLabel.textContent = state.status === 'ready'
    ? 'READY'
    : state.status === 'error'
      ? 'ATTENTION'
      : 'STARTING'

  if (state.status === 'ready') {
    elements.layer.classList.add('is-hidden')
    return
  }

  elements.layer.classList.remove('is-hidden')
  const failed = state.status === 'error'
  elements.title.textContent = failed ? 'Harness 无法启动' : '正在启动 Harness'
  elements.message.textContent = state.message || (failed ? '请查看日志后重试。' : '初始化插件运行时与本地服务。')
  elements.progress.hidden = failed
  elements.errorActions.hidden = !failed
}

async function restart() {
  elements.restartButton.disabled = true
  elements.retryButton.disabled = true
  try {
    render({ ...(await window.desktopHarness.getState()), status: 'starting', message: '正在重新启动本地服务' })
    await window.desktopHarness.restart()
  } finally {
    elements.restartButton.disabled = false
    elements.retryButton.disabled = false
  }
}

elements.workspaceButton.addEventListener('click', () => window.desktopHarness.chooseWorkspace())
elements.restartButton.addEventListener('click', restart)
elements.retryButton.addEventListener('click', restart)
elements.logsButton.addEventListener('click', () => window.desktopHarness.openLogDirectory())
elements.errorLogsButton.addEventListener('click', () => window.desktopHarness.openLogDirectory())

window.desktopHarness.onState(render)
render(await window.desktopHarness.getState())

// IPC is the primary update path. The low-frequency read also repairs state
// after renderer reloads or a ready event sent during a Chromium scheduling gap.
setInterval(async () => render(await window.desktopHarness.getState()), 2_000)
