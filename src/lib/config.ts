export const config = {
  supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL ?? '',
  supabaseKey: process.env.EXPO_PUBLIC_SUPABASE_KEY ?? '',
  posthogKey: process.env.EXPO_PUBLIC_POSTHOG_KEY ?? '',
  posthogHost: process.env.EXPO_PUBLIC_POSTHOG_HOST ?? 'https://us.i.posthog.com',

  /** Tentey's AI server (server/): transcription, notes, the daily recap and Ask. */
  apiUrl: (process.env.EXPO_PUBLIC_API_URL ?? '').replace(/\/+$/, ''),

  /** OAuth client ids for sending mail (public ids, not secrets). Empty hides that provider. */
  mail: {
    googleClientId: process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID ?? '',
    microsoftClientId: process.env.EXPO_PUBLIC_MICROSOFT_CLIENT_ID ?? '',
  },

  links: {
    site: 'https://tentey.com',
    privacy: 'https://tentey.com/privacy',
    terms: 'https://tentey.com/terms',
    support: 'https://tentey.com/support',
    source: 'https://github.com/roccotvon/tentey',
    supportEmail: 'roccos@provarion.ai',
  },
} as const;
