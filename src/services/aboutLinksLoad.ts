/** Only this fork supplies packages to the application's About page. */
import { fetchRemote } from './net'
import { parsePlatformReleases, type PlatformDownload } from './aboutLinks'
import { UPDATE_REPO, UPDATE_NAMESPACE } from './updateChannel'

const CACHE_KEY = UPDATE_NAMESPACE + '-about-downloads'
const BASE = 'https://github.com/' + UPDATE_REPO + '/releases/download/'
const TTL = 6 * 60 * 60 * 1000
export interface PlatformDownloadsResult { items: PlatformDownload[]; source: 'github' }
function trusted(items: unknown): items is PlatformDownload[] {
  return Array.isArray(items) && items.every(i => i && ['windows', 'mac', 'linux', 'android'].includes(i.platform)
    && typeof i.version === 'string' && Array.isArray(i.packages) && i.packages.length > 0
    && i.packages.every((p: any) => typeof p?.url === 'string' && p.url.startsWith(BASE)))
}
export async function loadPlatformDownloads(force = false): Promise<PlatformDownloadsResult> {
  let cached: { at: number; value: PlatformDownloadsResult } | null = null
  try {
    const raw = JSON.parse(localStorage.getItem(CACHE_KEY) ?? '')
    if (typeof raw?.at === 'number' && raw.value?.source === 'github' && trusted(raw.value.items)) cached = raw
  } catch { /* optional cache */ }
  if (!force && cached && cached.at > Date.now() - TTL) return cached.value
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 8000)
  try {
    const response = await fetchRemote('https://api.github.com/repos/' + UPDATE_REPO + '/releases?per_page=100', undefined,
      { headers: { accept: 'application/vnd.github+json' }, signal: controller.signal })
    if (!response.ok && response.status !== 404) throw new Error('HTTP ' + response.status)
    const releases = response.status === 404 ? [] : await response.json()
    const result: PlatformDownloadsResult = { items: parsePlatformReleases(releases, 'github', UPDATE_REPO), source: 'github' }
    try { localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), value: result })) } catch { /* optional cache */ }
    return result
  } catch (error) {
    if (cached) return cached.value
    throw error
  } finally { clearTimeout(timer) }
}
