import { serviceUrl } from './servicePolicy.ts'
const env = (import.meta as { env?: Record<string, unknown> }).env ?? {}
/** Empty means unavailable. No original-project fallback. */
export const ACCOUNT_SERVICE_URL = serviceUrl(env.VITE_BOOKISLAND_ACCOUNT_URL)
export const TRIAL_SERVICE_URL = serviceUrl(env.VITE_BOOKISLAND_AI_URL)
export const AMBIENT_SERVICE_URL = serviceUrl(env.VITE_BOOKISLAND_AMBIENT_URL)
