// A shared service's API mount from its address. Locally the address is given with its mount
// (http://127.0.0.1:3914/api); on Flect `calls` gives the bare service address
// (http://ledger.…:3000), and every baseworks service serves its API under /api (ADR 0003).

export function apiMount(url: string): string {
  const u = url.replace(/\/+$/, '')
  try {
    const p = new URL(u).pathname
    return p === '' || p === '/' ? `${u}/api` : u
  } catch {
    return u
  }
}
