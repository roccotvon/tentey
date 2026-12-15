import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * app.json plus one thing it can't hold: Google sign-in for sending mail redirects to the reversed
 * iOS client id, so that becomes a URL scheme when EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID is set.
 */
export default ({ config }: ConfigContext): ExpoConfig => {
  const google = (process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID ?? '').replace(/\.apps\.googleusercontent\.com$/, '');
  const schemes = [config.scheme ?? 'tentey'].flat().filter((s): s is string => Boolean(s));
  if (google) schemes.push(`com.googleusercontent.apps.${google}`);
  return { ...config, name: config.name ?? 'Tentey', slug: config.slug ?? 'tentey', scheme: schemes };
};
