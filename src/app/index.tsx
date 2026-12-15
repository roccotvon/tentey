import { Redirect, useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';

import { startListening } from '@/features/listen/listener';
import { useAuth } from '@/services/auth';
import { useSettings } from '@/state/settings';

/**
 * Entry. Signed out or not set up yet: the signup wall and setup. Otherwise Home.
 * `?listen=1` (a meeting nudge) also starts Tentey listening.
 */
export default function Index() {
  const consent = useSettings((s) => s.consent);
  const onboarded = useSettings((s) => s.onboarded);
  const { session, loading } = useAuth();
  const { listen } = useLocalSearchParams<{ listen?: string }>();
  useEffect(() => {
    if (listen === '1' && consent && session) void startListening();
  }, [listen, consent, session]);
  if (loading) return null;
  if (!session || !onboarded) return <Redirect href="/onboarding" />;
  return <Redirect href="/home" />;
}
