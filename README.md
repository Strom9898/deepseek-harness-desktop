# DeepSeek Harness Desktop

> An unofficial Windows desktop wrapper for [DeepSeek Harness](https://github.com/deepseek-ai/Dive), built with Electron.

DeepSeek Harness Desktop packages the official `@deepseek-ai/dsh` Web profile as a focused desktop experience. It keeps Harness features such as sessions, models, tools, skills, plugins, agent presets, goals, plans, subagents, workflows, terminal access, and workspace management, while adding a native application lifecycle and Windows integrations.

## Highlights

- Runs the Harness Web runtime as a private child process bound to `127.0.0.1`.
- Uses a native folder picker to choose and remember a workspace.
- Keeps profiles, credentials, settings, and conversation data in Electron's per-user data folder via `DSH_HOME`.
- Provides desktop actions for restart, workspace changes, logs, and the data directory.
- Loads the Harness UI in an isolated `WebContentsView`; Node integration is disabled.
- Opens external navigation in the system browser rather than inside the app.
- Stops the Harness process tree when the application quits or changes workspace.

## Requirements

- Windows 10 or later
- A current Node.js LTS release and npm (for development)
- A configured provider and API credential in Harness Settings

## Run locally

```powershell
npm install
npm start
```

On first launch, the app initializes the official `web` profile. Configure your model provider and credential from Harness Settings. Credentials remain in the local Harness data directory and are never exposed to the desktop renderer.

## Build

Create an unpacked app for smoke testing:

```powershell
npm run pack
```

Create a portable Windows executable:

```powershell
npm run dist:win
```

Build artifacts are written to `release/` and intentionally excluded from Git.

## Architecture

```text
Electron main process
  - native window, menus, dialogs, and logs
  - @deepseek-ai/dsh web --host 127.0.0.1 --port <free-port>
  - WebContentsView -> official Harness Web UI

Electron renderer
  - desktop toolbar and startup/error surface
```

This repository does not fork Harness product logic. Updating `@deepseek-ai/dsh` updates the embedded runtime and Web UI together, subject to upstream compatibility.

## Security and privacy

The runtime listens only on loopback (`127.0.0.1`). App data is stored locally under the Electron user-data directory. Never commit API keys, session data, or local runtime folders. Please report vulnerabilities privately as described in [SECURITY.md](SECURITY.md).

## Project status

This is an independent community project, not an official DeepSeek product. "DeepSeek" and related marks are trademarks of their respective owners. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for upstream attribution.

## Contributing

Contributions and issue reports are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request.

## License

The desktop wrapper in this repository is released under the [MIT License](LICENSE). Its dependencies remain subject to their own licenses.

