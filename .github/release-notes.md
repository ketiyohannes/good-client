## Good Client v0.3.1

### What's Fixed & New
- **Fixed macOS "damaged app" error:** Every macOS build now gets a valid deep ad-hoc code signature (`com.ketiyohannes.good-client`) with sealed resources and bound `Info.plist`, verified via `codesign --verify --deep --strict`.
- **Full Cross-Platform Builds:**
  - **macOS (Apple Silicon & Intel):** `Good-Client-0.3.1-mac-arm64.dmg` / `.zip` and `Good-Client-0.3.1-mac-x64.dmg` / `.zip`
  - **Windows (x64):** `Good-Client-0.3.1-win-x64.exe` (NSIS installer with multi-resolution icon)
  - **Linux (x64):** `Good-Client-0.3.1-linux-x64.AppImage` and `Good-Client-0.3.1-linux-x64.deb`
- **Windows AI CLI Detection:** Fixed executable discovery on Windows (`.exe`, `.cmd`, `.bat`) for local AI subscriptions.

### Included Features
- **In-App Feedback with Screenshots:** Submit bug reports, feature requests, or screenshots (`⌘V`, drag-and-drop, or browse up to 5 images) directly to `ketiyohannes@gmail.com` from the sidebar, **Help → Send Feedback…**, **Settings → Feedback**, or `⌘K`.
- **In-App Updates:** Automatically checks GitHub Releases, downloads updates with progress, and installs + relaunches cleanly on macOS.
- Unified multi-account inbox (Google & Microsoft OAuth 2.0 + IMAP/SMTP), customizable content filters, account filter bar with hover tooltips, global email search (`/` or `⌘⇧F`), right-click context menus, top-toolbar Markdown composer, local AI subscriptions + API keys, and automatic Light / Dark device appearance sync.

### Installation
- **macOS:** Download the `.dmg` for your Mac (`arm64` for Apple Silicon M1–M4, `x64` for Intel), drag **Good Client** to **Applications**. Because this build is not Apple-notarized, on first launch open **System Settings → Privacy & Security → Open Anyway** (or run `xattr -cr /Applications/Good\ Client.app`).
- **Windows:** Download and run `Good-Client-0.3.1-win-x64.exe` (if SmartScreen prompts, click **More info → Run anyway**).
- **Linux:** Download `Good-Client-0.3.1-linux-x64.AppImage` (`chmod +x` and run) or install `Good-Client-0.3.1-linux-x64.deb` with `sudo apt install ./Good-Client-0.3.1-linux-x64.deb`.
