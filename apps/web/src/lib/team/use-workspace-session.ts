// Reactive access to the persisted workspace session.
//
// `getSession()` reads localStorage once per call, so components that gate UI
// on the session (assign buttons, settings sections) went stale when AppLayout
// refreshed the session from /me after mount. This hook subscribes to the
// SESSION_CHANGE_EVENT dispatched by setSession/clearSession (plus the
// cross-tab `storage` event) and re-renders subscribers with the fresh value.

import { useSyncExternalStore } from "react"

import {
  SESSION_CHANGE_EVENT,
  SESSION_STORAGE_KEY,
  getSession,
  type WorkspaceSession,
} from "./session"

// useSyncExternalStore requires a referentially-stable snapshot; getSession()
// allocates a fresh object per call, so cache by the raw storage string.
let cachedRaw: string | null | undefined
let cachedSession: WorkspaceSession | null = null

function getSnapshot(): WorkspaceSession | null {
  // Test DOMs may expose `window` without `localStorage`; treat that as signed out.
  const raw = typeof window === "undefined" ? null : window.localStorage?.getItem(SESSION_STORAGE_KEY) ?? null
  if (raw !== cachedRaw) {
    cachedRaw = raw
    cachedSession = getSession()
  }
  return cachedSession
}

function subscribe(onStoreChange: () => void): () => void {
  window.addEventListener(SESSION_CHANGE_EVENT, onStoreChange)
  window.addEventListener("storage", onStoreChange)
  return () => {
    window.removeEventListener(SESSION_CHANGE_EVENT, onStoreChange)
    window.removeEventListener("storage", onStoreChange)
  }
}

export function useWorkspaceSession(): WorkspaceSession | null {
  return useSyncExternalStore(subscribe, getSnapshot, () => null)
}
