<div align="center">
  <img src="./src-tauri/icons/128x128@2x.png" alt="Workspace Plus" width="96" />

  <h1>Workspace Plus</h1>

  <p><strong>One task. One workspace. Everything in context.</strong></p>

  <p>A visual workspace for macOS that brings your apps, ideas, and progress together.</p>

  <p>Instead of trying to be an all-in-one app, Workspace Plus lets you build custom workspaces that connect the apps you already use—so you can manage multiple workspaces and stay in flow across tasks. You can sketch, organize notes, and draft ideas freely on an infinite canvas, keeping every tool and thought right where you need them.</p>

  <p>
    <a href="https://github.com/r-b-cheng/workspace-plus/releases/download/v1.1.0/Workspace-Plus-v1.1.0-macOS-universal.dmg"><strong>Download for macOS</strong></a>
    &nbsp;·&nbsp;
    <a href="#demo">Watch the demo</a>
    &nbsp;·&nbsp;
    <a href="https://github.com/r-b-cheng/workspace-plus/releases">All releases</a>
  </p>

  <p><sub>Apple Silicon &amp; Intel · Universal DMG</sub></p>
</div>

<p align="center">
  <img src="./assets/preview_workspace.png" alt="Workspace Plus product preview" width="100%" />
</p>

## Demo

https://github.com/user-attachments/assets/8217f9fd-828f-4a2f-8c49-02f99933c699

## Features

### Task Workspaces

Give every important task its own space. Organize your work into dedicated workspaces, each with its own collection of apps, notes, and visual canvas.

### Visual Canvas

Make room for your ideas. Arrange app cards alongside Markdown notes, sticky notes, images, and checklists. Sketch freely and draw connections as your workflow evolves.

### App & Window Management

Keep the tools you already use within reach. Add macOS apps to a workspace, launch them directly from the canvas, and focus their available windows.

### Quick Switching

Switch between tasks with a customizable global keyboard shortcut. Your canvas and app collection are saved for each workspace, so you can return to the context you left behind.

## Download & Installation

Download the [latest macOS release](https://github.com/r-b-cheng/workspace-plus/releases/latest). The Universal DMG supports both Apple Silicon and Intel Macs.

1. Open the DMG and drag Workspace Plus into Applications.
2. Launch Workspace Plus. If macOS blocks the first launch, review the app in **System Settings → Privacy & Security**. The current release is ad hoc signed and is not Apple-notarized.
3. To switch between external app windows, grant Workspace Plus permission in **System Settings → Privacy & Security → Accessibility**.

If you use v1.0.x, quit Workspace Plus and replace it in Applications with the new version. Starting with v1.1.0, Workspace Plus checks for updates on launch and periodically while running. You can also check in Settings. When you choose to update, the app downloads and verifies the signed update before installing it and restarting.

## Development

Built with Tauri, Rust, React, TypeScript, and Tailwind CSS.

With Node.js, Rust, and the macOS development prerequisites installed:

```bash
npm ci
npm run tauri dev
```

## Roadmap

Optional Chrome tab and tab-group management is planned for a future release. Individual Chrome tabs are not currently bound to workspaces.

## Feedback

Ideas, bug reports, and feature requests are welcome in [GitHub Issues](https://github.com/r-b-cheng/workspace-plus/issues).
