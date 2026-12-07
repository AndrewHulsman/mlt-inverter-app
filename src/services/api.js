// Thin client for the mlt-proxy Supabase Edge Function.
const BASE = (import.meta.env.VITE_SUPABASE_URL || '').replace(/\/$/, '') + '/functions/v1/mlt-proxy'
const ANON = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || ''
const TOKEN_KEY = 'mlt.appToken'

export function getToken() {
  return localStorage.getItem(TOKEN_KEY) || ''
}
export function setToken(t) {
  if (t) localStorage.setItem(TOKEN_KEY, t.trim())
  else localStorage.removeItem(TOKEN_KEY)
}

// One-time setup link: https://.../?token=XYZ  -> stored on the device, then removed from the address bar.
export function captureTokenFromUrl() {
  const url = new URL(window.location.href)
  const t = url.searchParams.get('token')
  if (t) {
    setToken(t)
    url.searchParams.delete('token')
    window.history.replaceState(null, '', url.pathname + url.search + url.hash)
  }
}

export class AuthError extends Error {}

export async function api(params, { timeoutMs = 60000 } = {}) {
  const token = getToken()
  if (!token) throw new AuthError('No access token set')
  const qs = new URLSearchParams(params).toString()
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(`${BASE}?${qs}`, {
      headers: { 'x-app-token': token, apikey: ANON },
      signal: ctrl.signal,
      cache: 'no-store',
    })
    const body = await res.json().catch(() => ({}))
    if (res.status === 401) throw new AuthError('Access token was rejected')
    if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`)
    return body
  } finally {
    clearTimeout(t)
  }
}
