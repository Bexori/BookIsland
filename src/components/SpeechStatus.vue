<script setup lang="ts">
import { computed } from 'vue'
import { speechStatus } from '../services/speechStatus'
import { useSettings } from '../stores/settings'
import { t } from '../i18n'

const settings = useSettings()
const engine = computed(() => {
  const selected = speechStatus.fallback || settings.ttsEngine
  if (selected === 'cloud') return t(`tts.cloudEngine.${settings.cloudTtsProvider}`)
  return t(`tts.currentEngine.${selected}`)
})
</script>

<template>
  <div class="speech-status" role="status" aria-live="polite">
    <span>{{ t('tts.currentEngineLabel', { engine }) }}</span>
    <span v-if="speechStatus.failed" class="speech-failure">{{ speechStatus.errorCode ? t(`tts.cloudError.${speechStatus.errorCode}`) : t('tts.fallbackReason') }} · {{ t('tts.fallbackActive') }}</span>
  </div>
</template>

<style scoped>
.speech-status { display: flex; flex-direction: column; gap: var(--space-1); font-size: var(--fs-caption); color: var(--text-2); }
.speech-failure { color: var(--danger); }
</style>
