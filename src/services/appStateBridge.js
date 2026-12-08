/**
 * Explicit module bridge to the active AppStateProvider without mutating window.appState / window.updateState.
 */

let bridgeGetState = null;
let bridgeUpdateState = null;

export function registerAppStateBridge({ getAppState, updateState }) {
  bridgeGetState = typeof getAppState === 'function' ? getAppState : null;
  bridgeUpdateState = typeof updateState === 'function' ? updateState : null;
  return () => {
    if (bridgeGetState === getAppState) bridgeGetState = null;
    if (bridgeUpdateState === updateState) bridgeUpdateState = null;
  };
}

export function getBridgedAppState() {
  return bridgeGetState ? bridgeGetState() : null;
}

export function updateBridgedAppState(updates) {
  if (bridgeUpdateState) {
    bridgeUpdateState(updates);
    return true;
  }
  return false;
}
