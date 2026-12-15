import * as Network from 'expo-network';

const offline = (s: Network.NetworkState) => s.isConnected === false || s.isInternetReachable === false;

/** False only when the phone says it has no connection; unknown counts as online. */
export function useOnline(): boolean {
  return !offline(Network.useNetworkState());
}

/** Calls back each time the connection comes back. Returns the stop function. */
export function onReconnect(run: () => void): () => void {
  let was = true;
  try {
    const sub = Network.addNetworkStateListener((s) => {
      const now = !offline(s);
      if (now && !was) run();
      was = now;
    });
    return () => sub.remove();
  } catch {
    return () => {};
  }
}
