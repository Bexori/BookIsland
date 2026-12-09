<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import AppSelect from './AppSelect.vue'
import { useSettings } from '../stores/settings'
import { t } from '../i18n'
import { toast } from '../services/toast'
import { cloudErrorCode, cloudSynthesize, MINIMAX_MODELS, voicesOf, type CloudProvider } from '../services/cloudTts'
import { playAudio } from '../services/edgeTts'
import { resetEdgeFailure } from '../services/tts'
import { applyCloudProfile, captureCloudProfile } from '../services/cloudTtsProfiles'
import { askConfirm } from '../services/confirm'

defineProps<{ busy?: boolean }>()
const settings = useSettings()
const CUSTOM = '__custom__'
const profileId = ref('')
const profileName = ref('')
const profileOptions = computed(() => [{ value: '', label: t('tts.profileNone') }, ...settings.cloudTtsProfiles.map(profile => ({ value: profile.id, label: profile.name }))])
const selectedProfile = computed({
  get: () => profileId.value,
  set: id => {
    profileId.value = id
    const profile = settings.cloudTtsProfiles.find(item => item.id === id)
    if (profile) { applyCloudProfile(settings, profile); profileName.value = profile.name }
  },
})
function saveProfile() {
  const name = profileName.value.trim()
  if (!name) return
  const old = settings.cloudTtsProfiles.find(item => item.id === profileId.value)
  const id = old?.id ?? crypto.randomUUID()
  const profile = { id, name, config: captureCloudProfile(settings) }
  settings.cloudTtsProfiles = old ? settings.cloudTtsProfiles.map(item => item.id === id ? profile : item) : [...settings.cloudTtsProfiles, profile]
  profileId.value = id
  toast(t('tts.profileSaved'), 'success')
}
async function deleteProfile() {
  if (!profileId.value || !(await askConfirm(t('tts.profileDeleteConfirm')))) return
  settings.cloudTtsProfiles = settings.cloudTtsProfiles.filter(item => item.id !== profileId.value)
  profileId.value = ''
  profileName.value = ''
}

type Service = 'minimax-cn' | 'minimax-global' | 'doubao' | 'custom' | 'mimo'
const service = computed<Service>({
  get: () => settings.cloudTtsProvider === 'mimo' ? 'mimo' : settings.cloudTtsProvider === 'custom' ? 'custom' : settings.cloudTtsProvider === 'doubao' ? 'doubao' : settings.minimaxRegion === 'global' ? 'minimax-global' : 'minimax-cn',
  set: value => {
    settings.cloudTtsProvider = (value === 'mimo' ? 'mimo' : value === 'custom' ? 'custom' : value === 'doubao' ? 'doubao' : 'minimax') as CloudProvider
    if (value.startsWith('minimax')) settings.minimaxRegion = value === 'minimax-global' ? 'global' : 'cn'
  },
})
const serviceOptions = computed(() => [
  { value: 'minimax-cn', label: t('tts.cloudMinimaxCn') },
  { value: 'minimax-global', label: t('tts.cloudMinimaxGlobal') },
  { value: 'doubao', label: t('tts.cloudDoubao') },
  { value: 'mimo', label: t('tts.cloudMimo') },
  { value: 'custom', label: t('tts.cloudCustom') },
])

const isDoubao = computed(() => settings.cloudTtsProvider === 'doubao')
const isCustom = computed(() => settings.cloudTtsProvider === 'custom')
const isMimo = computed(() => settings.cloudTtsProvider === 'mimo')
const canAudition = computed(() => isCustom.value
  ? !!(settings.customTtsUrl.trim() && settings.customTtsModel.trim() && settings.customTtsVoice.trim())
  : !!apiKey.value.trim())
const apiKey = computed({
  get: () => isMimo.value ? settings.mimoApiKey : isCustom.value ? settings.customTtsApiKey : isDoubao.value ? settings.doubaoApiKey : settings.minimaxApiKey,
  set: value => { if (isMimo.value) settings.mimoApiKey = value; else if (isCustom.value) settings.customTtsApiKey = value; else if (isDoubao.value) settings.doubaoApiKey = value; else settings.minimaxApiKey = value },
})
const voice = computed({
  get: () => isMimo.value ? settings.mimoVoice : isCustom.value ? settings.customTtsVoice : isDoubao.value ? settings.doubaoVoice : settings.minimaxVoice,
  set: value => { if (isMimo.value) settings.mimoVoice = value; else if (isCustom.value) settings.customTtsVoice = value; else if (isDoubao.value) settings.doubaoVoice = value; else settings.minimaxVoice = value },
})

const inCatalog = () => voicesOf(settings.cloudTtsProvider).some(v => v.id === voice.value)
const customMode = ref(!inCatalog())
const voiceChoice = computed({
  get: () => customMode.value ? CUSTOM : voice.value,
  set: value => {
    customMode.value = value === CUSTOM
    voice.value = value === CUSTOM ? '' : value
  },
})
const voiceOptions = computed(() => [
  ...voicesOf(settings.cloudTtsProvider).map(v => ({
    value: v.id,
    label: v.label,
    group: v.id === 'mimo_default' ? t('tts.cloudGroupOther') : t(v.gender === 'female' ? 'tts.cloudGroupFemale' : 'tts.cloudGroupMale'),
  })),
  { value: CUSTOM, label: t('tts.cloudVoiceCustom'), group: t('tts.cloudGroupOther') },
])
const modelOptions = MINIMAX_MODELS.map(m => ({ value: m, label: m }))

watch([() => settings.cloudTtsProvider, voice], () => { customMode.value = !inCatalog() })
// 改了配置就重新尝试, 不沿用上一次配置失败后的回退状态
watch([service, apiKey, voice, () => settings.minimaxModel, () => settings.doubaoAppId, () => settings.customTtsUrl, () => settings.customTtsModel], () => resetEdgeFailure())

const auditioning = ref(false)
const checking = ref(false)
const connectionStatus = ref('')
let connectionRevision = 0
watch([service, apiKey, voice, () => settings.customTtsUrl, () => settings.customTtsModel, () => settings.minimaxModel, () => settings.doubaoAppId], () => { connectionRevision++; connectionStatus.value = '' }, { flush: 'sync' })
async function checkConnection() {
  if (checking.value || auditioning.value) return
  checking.value = true
  const revision = connectionRevision
  connectionStatus.value = t('tts.connectionChecking')
  try {
    const blob = await cloudSynthesize(settings, t('tts.sampleText'), settings.ttsRate)
    if (!blob.size) throw new Error('Empty audio')
    if (revision === connectionRevision) connectionStatus.value = t('tts.connectionSuccess')
  } catch (error) {
    const code = cloudErrorCode(error)
    if (revision === connectionRevision) connectionStatus.value = code ? t(`tts.cloudError.${code}`) : t('tts.auditionFailed')
  } finally { checking.value = false }
}
async function audition() {
  if (auditioning.value || checking.value) return
  auditioning.value = true
  try {
    await playAudio(await cloudSynthesize(settings, t('tts.sampleText'), settings.ttsRate))
  } catch (e) {
    const code = cloudErrorCode(e)
    toast(code ? t(`tts.cloudError.${code}`) : t('tts.auditionFailed'), 'error', 6000)
  } finally {
    auditioning.value = false
  }
}
</script>

<template>
  <div class="cloud-tts">
    <details class="cloud-profiles">
      <summary>{{ t('tts.profiles') }}</summary>
      <label class="cloud-field"><span>{{ t('tts.profileSelect') }}</span><AppSelect v-model="selectedProfile" :options="profileOptions" :disabled="busy" :aria-label="t('tts.profileSelect')" /></label>
      <label class="cloud-field"><span>{{ t('tts.profileName') }}</span><input v-model="profileName" class="input" :placeholder="t('tts.profileNamePh')" maxlength="60" /></label>
      <div class="cloud-actions"><button class="btn btn-sm" :disabled="!profileName.trim()" @click="saveProfile">{{ t('tts.profileSave') }}</button><button class="btn btn-sm" :disabled="!profileId" @click="deleteProfile">{{ t('tts.profileDelete') }}</button></div>
      <p class="cloud-hint">{{ t('tts.profileLocalHint') }}</p>
    </details>
    <label class="cloud-field">
      <span>{{ t('tts.cloudService') }}</span>
      <AppSelect v-model="service" :options="serviceOptions" :aria-label="t('tts.cloudService')" />
    </label>
    <label v-if="isCustom" class="cloud-field">
      <span>{{ t('tts.cloudEndpoint') }}</span>
      <input v-model="settings.customTtsUrl" class="input" type="url" autocomplete="off" spellcheck="false" placeholder="https://your-service.example/v1/audio/speech" />
    </label>
    <label class="cloud-field">
      <span>{{ t('tts.cloudKey') }}</span>
      <input v-model="apiKey" class="input" type="password" autocomplete="new-password" :placeholder="t('tts.cloudKeyPh')" />
    </label>
    <label v-if="isDoubao" class="cloud-field">
      <span>{{ t('tts.cloudAppId') }}</span>
      <input v-model="settings.doubaoAppId" class="input" autocomplete="off" :placeholder="t('tts.cloudAppIdPh')" />
    </label>
    <label v-else-if="isMimo" class="cloud-field">
      <span>{{ t('tts.cloudModel') }}</span>
      <input class="input" value="mimo-v2.5-tts" readonly />
    </label>
    <label v-else-if="isCustom" class="cloud-field">
      <span>{{ t('tts.cloudModel') }}</span>
      <input v-model="settings.customTtsModel" class="input" autocomplete="off" spellcheck="false" :placeholder="t('tts.cloudCustomModelPh')" />
    </label>
    <label v-else class="cloud-field">
      <span>{{ t('tts.cloudModel') }}</span>
      <AppSelect v-model="settings.minimaxModel" :options="modelOptions" :aria-label="t('tts.cloudModel')" />
    </label>
    <div class="cloud-field">
      <span>{{ t('tts.voice') }}</span>
      <div class="cloud-voice">
        <input v-if="isCustom" v-model="voice" class="input" :aria-label="t('tts.cloudVoiceId')" autocomplete="off" spellcheck="false" :placeholder="t('tts.cloudVoiceIdPh')" />
        <AppSelect v-else v-model="voiceChoice" :options="voiceOptions" :aria-label="t('tts.voice')" />
        <button class="btn btn-sm" :disabled="busy || auditioning || checking || !canAudition" @click="audition">{{ t('tts.audition') }}</button>
      </div>
    </div>
    <label v-if="customMode && !isCustom" class="cloud-field">
      <span>{{ t('tts.cloudVoiceId') }}</span>
      <input v-model="voice" class="input" autocomplete="off" spellcheck="false" :placeholder="t('tts.cloudVoiceIdPh')" />
    </label>
    <p class="cloud-hint">{{ t('tts.cloudHint') }}</p>
    <div class="cloud-actions"><button class="btn btn-sm" :disabled="busy || checking || auditioning || !canAudition" @click="checkConnection">{{ checking ? t('tts.connectionChecking') : t('tts.connectionCheck') }}</button><span role="status" aria-live="polite">{{ connectionStatus }}</span></div>
    <p class="cloud-hint">{{ t('tts.connectionCostHint') }}</p>
    <p v-if="isCustom" class="cloud-hint">{{ t('tts.cloudCustomHint') }}</p>
    <p v-if="isMimo" class="cloud-hint">{{ t('tts.cloudMimoHint') }}</p>
  </div>
</template>

<style scoped>
.cloud-profiles { display: flex; flex-direction: column; }
.cloud-profiles summary { cursor: pointer; margin-bottom: var(--space-2); }
.cloud-profiles .cloud-field { margin-block: var(--space-2); }
.cloud-actions { display: flex; align-items: center; flex-wrap: wrap; gap: var(--space-2); font-size: var(--fs-caption); }
.cloud-tts {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  width: 100%;
  min-width: 0;
}
.cloud-field {
  display: grid;
  grid-template-columns: 64px minmax(0, 1fr);
  align-items: center;
  gap: var(--space-2);
  font-size: var(--fs-small);
  color: var(--text-2);
}
.cloud-voice {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
}
.cloud-voice > :first-child {
  flex: 1;
  min-width: 0;
}
.cloud-hint {
  margin: 0;
  font-size: var(--fs-caption);
  line-height: 1.5;
  color: var(--text-3);
}
</style>
