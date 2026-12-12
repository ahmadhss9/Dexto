# Dexto

<p align="center">
  <img src="src/assets/dexto.png" alt="Dexto Windows app icon, an orange D shaped like a browser window" width="180">
</p>

**Your Web. Your Desktop.**

Created by Ahmad Hassan. [Support on GitHub](https://github.com/ahmadhss9)

Dexto is a Windows desktop app builder that turns HTTP and HTTPS websites into standalone apps with MSI installers. Enter a URL and app name, upload an optional PNG or ICO, and choose the window and navigation settings. Builds shows the current stage and logs. My Apps provides recent installers, their locations, and local installer removal.

## Install Dexto

Download the latest Windows x64 MSI from [GitHub Releases](https://github.com/ahmadhss9/Dexto/releases/latest), then open it and follow the installer prompts.

## App preview

![Dexto Dashboard in Light mode, showing the app icon, New app button, and recent Windows installer builds](docs/images/dexto-dashboard.png)

Use the **Theme** menu to choose Light, Dark, or System.

## Windows setup

Dexto builds locally using the [Pake CLI](https://github.com/tw93/Pake/tree/V3.22.0). The Windows machine that creates apps needs:

- Node.js 22.12 or newer with npm. [Node.js downloads](https://nodejs.org/en/download)
- Rust installed through rustup with the stable MSVC toolchain. [Rust downloads](https://rustup.rs/)
- Visual Studio's **Desktop development with C++** workload, an installed Windows SDK, and the C++ compiler for your architecture. [Tauri Windows prerequisites](https://v2.tauri.app/start/prerequisites/#windows)
- Microsoft Edge WebView2 Runtime and an internet connection for dependencies on the first build. The generated MSI uses WiX, which can require the optional Windows VBScript feature. [Tauri Windows installer guide](https://v2.tauri.app/distribute/windows-installer/)

Once these tools are installed, app creation takes place inside Dexto. Each generated app installs separately and can open from Windows while Dexto is closed. Generated apps use WebView2 and load their website over the network.

## Development

Run these commands from the project root with pnpm 10.26.2 available on your PATH.

```powershell
pnpm install --frozen-lockfile
pnpm desktop:dev
```

`pnpm dev` serves the browser preview at `http://127.0.0.1:1420`. `pnpm build` type-checks and bundles the frontend. `pnpm desktop:build` stages the packaging engine and creates the Dexto MSI under `src-tauri/target/release/bundle/msi`.

## Packaging and app history

React and Tauri handle the user interface and native commands. The Rust backend manages build history, streams engine logs to disk, and launches the Node.js runner without a console window. The runner uses the pinned upstream CLI to build an MSI. Staging adds a CLI switch for the resize setting already implemented by the upstream Rust window. The application description is displayed in Dexto’s library.

Dexto stores each build and its output inside `%LOCALAPPDATA%\com.dexto.desktop\builds`. Removing a local installer from My Apps deletes its MSI and retains the build history. Windows Settings manages installed copies.

The bundled upstream engine retains its GPL-3.0-or-later license and its [generated-output license exception](https://github.com/tw93/Pake/blob/V3.22.0/LICENSE-EXCEPTION). The corresponding upstream source is available at the linked release tag. Dexto’s CLI adapter is in [scripts/stage-engine.mjs](scripts/stage-engine.mjs).
