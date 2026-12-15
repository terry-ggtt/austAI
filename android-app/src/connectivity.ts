import { addNetworkStateListener, getNetworkStateAsync, type NetworkState } from 'expo-network';
import { AppState } from 'react-native';

// One native listener for the app. Only read requests subscribe to recovery events.
const listeners = new Set<() => void>();
export function onReconnect(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function watchConnectivity() {
  let disconnected = false;
  let disposed = false;
  let revision = 0;
  function update(state: NetworkState) {
    if (disposed) return;
    if (state.isConnected === false || state.isInternetReachable === false) disconnected = true;
    else if (state.isConnected && disconnected && AppState.currentState === 'active') {
      disconnected = false;
      listeners.forEach(retry => retry());
    }
  }
  function sample() {
    const current = ++revision;
    void getNetworkStateAsync().then(state => { if (revision === current) update(state); }).catch(() => {});
  }
  const network = addNetworkStateListener(state => { ++revision; update(state); });
  const foreground = AppState.addEventListener('change', state => { if (state === 'active') sample(); });
  sample();
  return () => { disposed = true; network.remove(); foreground.remove(); };
}
