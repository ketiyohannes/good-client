## Good Client v0.1.0

A developer-focused desktop email client with unified accounts, customizable content filters, and AI assistance powered by your existing subscriptions or API keys.

### Highlights
- **Unified multi-account inbox** with Google & Microsoft OAuth 2.0 (PKCE) and standard IMAP/SMTP
- **Customizable content filters & shipped profiles** (Developer, Bulk & automated, Everyday) with PR/CI/issue entity grouping
- **Account filter bar & instant hover tooltips** on colored account markers
- **Global email search** (`/` or `⌘⇧F`) supporting `from:`, `to:`, `subject:`, `account:`, `in:`, `has:attachment`, `is:unread`, and `is:starred`
- **Right-click context menus** across threads, sidebar views, drafts, and messages — including **Mark all as read**, copy actions, snooze, and move
- **Top-toolbar Markdown composer** with undo-send, send-later scheduling, draft history, and inline AI drafting
- **Existing AI subscriptions + model picker** — Antigravity, Claude Code (Agent SDK), Codex App Server, Cursor, and OpenCode, plus keychain-encrypted **API keys** (Anthropic, OpenAI, Google Gemini, OpenRouter / custom OpenAI-compatible) as an alternative
- **Follows device theme** automatically (macOS Light & Dark mode) with quick override controls

### macOS Installation (Apple Silicon)
1. Download **Good-Client-0.1.0-arm64.dmg**, open it, and drag **Good Client** to **Applications**.
2. Because this release is unsigned (ad-hoc), on first launch right-click **Good Client.app → Open** (or run `xattr -cr /Applications/Good\ Client.app`).
