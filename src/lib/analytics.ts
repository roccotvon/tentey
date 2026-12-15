import PostHog from 'posthog-react-native';

import { config } from './config';

/**
 * Product analytics (spec 05 "Instrument …"). Never sends audio, transcripts or
 * notes: only event names and small numeric/enum properties.
 */

let client: PostHog | null = null;

export function getAnalytics(): PostHog | null {
  if (!config.posthogKey) return null;
  if (!client) {
    client = new PostHog(config.posthogKey, {
      host: config.posthogHost,
      captureAppLifecycleEvents: true,
      enableSessionReplay: false,
    });
  }
  return client;
}

export type AnalyticsEvent = string;

export function track(event: AnalyticsEvent, props?: Record<string, string | number | boolean | null>) {
  try {
    getAnalytics()?.capture(event, props ?? undefined);
  } catch {
    // Analytics must never break the app.
  }
}

/** Links everything this device did before sign-in to the account. */
export function identify(userId: string, props?: Record<string, string | number | boolean | null>) {
  try {
    getAnalytics()?.identify(userId, props);
  } catch {}
}

/**
 * Saves properties on the person in PostHog (onboarding answers, last step
 * reached, plan) so funnels and cohorts can be broken down by them.
 */
export function setPerson(props: Record<string, string | number | boolean | null>) {
  try {
    getAnalytics()?.setPersonProperties(props);
  } catch {}
}

export function resetAnalytics() {
  try {
    getAnalytics()?.reset();
  } catch {}
}
