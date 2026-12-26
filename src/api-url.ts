// In dev the API must be reached through the same host name as the page
// (localhost vs 127.0.0.1 are different sites to the browser, and the
// SameSite=Lax session cookie would not be sent cross-site, which broke
// the CRM login when the page was opened via 127.0.0.1).
export const apiUrl = ((import.meta.env.VITE_API_URL as string | undefined)
  || (import.meta.env.DEV ? `http://${typeof window === 'undefined' ? 'localhost' : window.location?.hostname ?? 'localhost'}:8787` : '')).replace(/\/$/, '')
