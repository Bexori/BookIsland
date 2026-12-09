import type { CloudTtsSettings } from './cloudTts'

export interface CloudTtsProfile {
  id: string
  name: string
  config: Partial<CloudTtsSettings> & { cloudTtsProvider: CloudTtsSettings['cloudTtsProvider'] }
}
const fields = {
  minimax: ['minimaxRegion', 'minimaxModel', 'minimaxVoice', 'minimaxApiKey'],
  doubao: ['doubaoVoice', 'doubaoApiKey', 'doubaoAppId'],
  mimo: ['mimoVoice', 'mimoApiKey'],
  custom: ['customTtsUrl', 'customTtsModel', 'customTtsVoice', 'customTtsApiKey'],
} as const

/** A profile contains only its provider's fields; never captures other providers' credentials. */
export function captureCloudProfile(settings: CloudTtsSettings): CloudTtsProfile['config'] {
  const config: Record<string, unknown> = { cloudTtsProvider: settings.cloudTtsProvider }
  for (const key of fields[settings.cloudTtsProvider]) config[key] = settings[key] ?? ''
  return config as CloudTtsProfile['config']
}

export function applyCloudProfile(settings: CloudTtsSettings, profile: CloudTtsProfile) {
  const config = profile.config
  if (!config || !Object.prototype.hasOwnProperty.call(fields, config.cloudTtsProvider)) return
  settings.cloudTtsProvider = config.cloudTtsProvider
  for (const key of fields[config.cloudTtsProvider]) {
    if (typeof config[key] === 'string') Object.assign(settings, { [key]: config[key] })
  }
}
