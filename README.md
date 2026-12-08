# Good Client

<p align="center">
  <img src="build/icon.png" alt="Good Client" width="128" />
</p>

A desktop mail client for developers and power users. Every account syncs into one local store,
and the sidebar sorts mail with filters you define instead of by account. Filter profiles for
common cases (code review and pipelines, bulk mail, receipts and travel) ship with the app.

## Run & Package

```bash
pnpm install
pnpm dev                    # development, with hot reload
pnpm build && pnpm start    # production preview
pnpm dist                   # package macOS .dmg and .zip into dist/
```

Requires Node 22.5 or later. Add an account under Settings → Accounts, or pick "Explore with demo
mail" on the first screen.

## Signing in

Google and Microsoft accounts sign in with OAuth 2.0 (authorization code with PKCE, loopback
redirect, system browser). The app stores only a refresh token, encrypted with the OS keychain.
Sign-in needs an OAuth client that you register once per provider and enter under
Settings → Accounts → OAuth clients, or pass in the environment:

| Provider  | Registration | Environment |
| --------- | ------------ | ----------- |
| Google    | Cloud Console → Credentials → OAuth client ID → Desktop app. Scope `https://mail.google.com/`. | `GOOD_CLIENT_GOOGLE_CLIENT_ID`, `GOOD_CLIENT_GOOGLE_CLIENT_SECRET` |
| Microsoft | Entra → App registrations → Mobile and desktop application, redirect URI `http://localhost`, delegated permissions `IMAP.AccessAsUser.All` and `SMTP.Send`. | `GOOD_CLIENT_MICROSOFT_CLIENT_ID` |

Other servers connect over IMAP and SMTP with a password or app password ("Other mail server").

## Checks

```bash
pnpm typecheck
pnpm test         # classifier, store, filters, rules, OAuth flow, and IMAP/SMTP against local servers
pnpm test:live    # agent backends against your signed-in Claude and Codex subscriptions
```

## Architecture

```
src/shared     Domain types, the typed IPC contract, condition matching, filter profiles, presets
src/main
  db           SQLite schema and all queries (node:sqlite with FTS5 search)
  mail         MailProvider interface, IMAP/SMTP and demo providers, ingestion, MailService
  classify     Detects what a message is (a fact filters can test) and PR / issue / pipeline identity
  filters      FilterService: profiles, ordering, and which filter claims each message
  auth         OAuth 2.0 sign-in and access-token refresh
  automation   Rule engine and built-in automations
  ai           Subscription backends (Antigravity, Claude Agent SDK, Codex app-server, Cursor, OpenCode via ACP), API-key backends, and the mail-tools MCP server
src/preload    The single bridge exposed to the renderer
src/renderer   React UI; every control comes from components/ui.tsx
```

- **Providers.** Everything above `MailProvider` is provider-independent. A new backend (Gmail API,
  Microsoft Graph, JMAP) implements that one interface.
- **Filters.** A filter is a sidebar view with conditions over sender, recipients, subject, body,
  account, headers, attachment names, and the detected message type. Filters are checked in order
  and the first match claims the message; the rest stays in the inbox. Editing, reordering, or
  removing a filter re-evaluates stored mail. A manual move pins a thread to its view.
- **Threads.** Notifications about the same pull request, issue, or pipeline share one thread, even
  across accounts. Ordinary mail threads by its reference chain.
- **AI & models.** Works out of the box with your existing local AI subscriptions — **Antigravity**
  (`antigravity acp`), **Claude Code** (Claude Agent SDK), **Codex** (`codex app-server`), **Cursor**
  (`agent acp` / CLI), and **OpenCode** (`opencode acp`) — with per-provider model selection under
  Settings → AI & models and quick switching in the Assistant panel and Composer. **API keys**
  (Anthropic, OpenAI, Google Gemini, OpenRouter / custom OpenAI-compatible) are available as a
  separate alternative, stored encrypted in the OS keychain. Both subscription agents (via a
  loopback MCP server) and API-key backends share the same five mail tools (search, list, read,
  create draft, propose rule). No tool can send mail.
- **Security.** Passwords, OAuth refresh tokens, and API keys are encrypted with the OS keychain.
  Mail HTML renders in a sandboxed frame without scripts, and remote images are blocked unless
  allowed.
