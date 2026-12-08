## Good Client v0.2.0

### What's New
- **In-App Updates:** Good Client now automatically checks GitHub Releases for new versions, downloads updates with a live progress bar, and installs + relaunches the app seamlessly in one click from the sidebar banner, **Good Client → Check for Updates…**, **Settings → General**, or the Command Palette (`⌘K`).

### Included Features
- Unified multi-account inbox (Google & Microsoft OAuth 2.0 + IMAP/SMTP) with customizable content filters & shipped profiles
- Account filter bar with instant hover tooltips on colored account dots
- Global email search (`/` or `⌘⇧F`) with operators (`from:`, `to:`, `subject:`, `account:`, `in:`, `has:attachment`, `is:unread`, `is:starred`)
- Right-click context menus across threads, sidebar views, drafts, and messages (including **Mark all as read** and copy actions)
- Top-toolbar Markdown composer with undo-send, send-later scheduling, draft history, and inline AI drafting
- Local AI subscriptions (**Antigravity**, **Claude Code**, **Codex App Server**, **Cursor**, **OpenCode**) with model picker + keychain-encrypted **API keys** as an alternative
- Automatic macOS Light / Dark device appearance sync

### macOS Installation (Apple Silicon)
1. Download **Good-Client-0.2.0-arm64.dmg**, open it, and drag **Good Client** to **Applications** (or update directly inside the app once installed).
2. Because this release is ad-hoc signed, on first manual install right-click **Good Client.app → Open** (or run `xattr -cr /Applications/Good\ Client.app`).
