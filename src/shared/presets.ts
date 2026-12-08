import type { ImapAccountInput } from './types'

type ServerSettings = Pick<
  ImapAccountInput,
  'imapHost' | 'imapPort' | 'imapSecure' | 'smtpHost' | 'smtpPort' | 'smtpSecure'
>

interface ProviderPreset extends ServerSettings {
  domains: string[]
  /** Shown under the password field. Most large providers reject the normal account password. */
  passwordHint: string
}

const PRESETS: ProviderPreset[] = [
  {
    domains: ['gmail.com', 'googlemail.com'],
    imapHost: 'imap.gmail.com',
    imapPort: 993,
    imapSecure: true,
    smtpHost: 'smtp.gmail.com',
    smtpPort: 465,
    smtpSecure: true,
    passwordHint: 'Use a Google app password (Google Account → Security → 2-Step Verification → App passwords).'
  },
  {
    domains: ['outlook.com', 'hotmail.com', 'live.com', 'office365.com'],
    imapHost: 'outlook.office365.com',
    imapPort: 993,
    imapSecure: true,
    smtpHost: 'smtp.office365.com',
    smtpPort: 587,
    smtpSecure: false,
    passwordHint: 'Use an app password. Accounts that only allow OAuth sign-in are not supported yet.'
  },
  {
    domains: ['icloud.com', 'me.com', 'mac.com'],
    imapHost: 'imap.mail.me.com',
    imapPort: 993,
    imapSecure: true,
    smtpHost: 'smtp.mail.me.com',
    smtpPort: 587,
    smtpSecure: false,
    passwordHint: 'Use an app-specific password from appleid.apple.com.'
  },
  {
    domains: ['fastmail.com', 'fastmail.fm'],
    imapHost: 'imap.fastmail.com',
    imapPort: 993,
    imapSecure: true,
    smtpHost: 'smtp.fastmail.com',
    smtpPort: 465,
    smtpSecure: true,
    passwordHint: 'Use a Fastmail app password with IMAP and SMTP access.'
  },
  {
    domains: ['yahoo.com'],
    imapHost: 'imap.mail.yahoo.com',
    imapPort: 993,
    imapSecure: true,
    smtpHost: 'smtp.mail.yahoo.com',
    smtpPort: 465,
    smtpSecure: true,
    passwordHint: 'Use a Yahoo app password.'
  }
]

export interface ResolvedPreset {
  settings: ServerSettings
  passwordHint: string
  known: boolean
}

/** Server settings for an address. Unknown domains get the conventional imap./smtp. guess. */
export function presetForEmail(email: string): ResolvedPreset {
  const domain = email.split('@')[1]?.toLowerCase().trim() ?? ''
  const preset = PRESETS.find((p) => p.domains.includes(domain))
  if (preset) {
    const { domains: _domains, passwordHint, ...settings } = preset
    return { settings, passwordHint, known: true }
  }
  return {
    settings: {
      imapHost: domain ? `imap.${domain}` : '',
      imapPort: 993,
      imapSecure: true,
      smtpHost: domain ? `smtp.${domain}` : '',
      smtpPort: 465,
      smtpSecure: true
    },
    passwordHint:
      'Google Workspace and Microsoft 365 addresses on a custom domain use the Gmail or Outlook servers and an app password.',
    known: false
  }
}
