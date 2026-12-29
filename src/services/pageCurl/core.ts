export type CurlDirection = 1 | -1
export const CURL_DURATION = 300
export const CURL_DISTANCE = 1 / 3
export const CURL_VELOCITY = 0.5 // CSS px per millisecond, toward the destination
export function curlProgress(start: number, current: number, width: number, direction: CurlDirection) {
  return Math.max(0, Math.min(1, (start - current) * direction / Math.max(1, width)))
}
export function shouldCompleteCurl(progress: number, velocity: number, boundary = false) {
  return !boundary && (progress > CURL_DISTANCE || velocity > CURL_VELOCITY)
}
/** The shader uses the same cylindrical bend, in page-width units. */
export function curlPoint(x: number, progress: number, y = 0.5, originY = 0.5) {
  const radius = 0.11 + 0.02 * Math.sin(Math.PI * progress)
  const crease = 1 - progress * (1 + Math.PI * radius) + (y - originY) * 0.08 * Math.sin(Math.PI * progress)
  const distance = Math.max(0, x - crease), angle = Math.min(Math.PI, distance / radius)
  return {x:distance ? crease + radius * Math.sin(angle) - Math.max(0, distance - Math.PI * radius) : x,
    z:radius * (1 - Math.cos(angle)),front:Math.cos(angle)>=0}
}
