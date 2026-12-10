<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { t } from '../../i18n'
import { RELEASES_URL, REPO_URL } from '../../services/updater'
import { openExternal } from '../../services/externalLinks'
import { toast } from '../../services/toast'
import { detectPlatform, type PackageKind, type PlatformDownload } from '../../services/aboutLinks'
import { loadPlatformDownloads } from '../../services/aboutLinksLoad'
import { consumeCommunityFocus } from '../../services/diagnostics'
import DiagnosticsPanel from './DiagnosticsPanel.vue'
const LABEL = { windows: 'Windows', mac: 'macOS', linux: 'Linux', android: 'Android', ios: 'iOS' }
const PKG_KEY: Record<PackageKind, string> = { installer: 'settings.pkgInstaller', windowsArm64: 'settings.pkgWindowsArm64', appleSilicon: 'settings.pkgAppleSilicon', intel: 'settings.pkgIntel', appimage: 'settings.pkgAppImage', deb: 'settings.pkgDeb', rpm: 'settings.pkgRpm', apk: 'settings.pkgApk', testflight: 'settings.pkgTestflight' }
const thisPlatform = detectPlatform(navigator.userAgent)
const downloads = ref<PlatformDownload[]>([])
const state = ref<'loading' | 'ready' | 'failed'>('loading')
const rows = computed(() => [...downloads.value.filter(d => d.platform === thisPlatform), ...downloads.value.filter(d => d.platform !== thisPlatform)])
async function open(url: string) { try { await openExternal(url) } catch { toast(t('update.cannotOpenLink'), 'error') } }
onMounted(async () => {
  if (consumeCommunityFocus()) void nextTick(() => document.getElementById('about-community-title')?.scrollIntoView({ block: 'start' }))
  try { downloads.value = (await loadPlatformDownloads()).items; state.value = 'ready' } catch { state.value = 'failed' }
})
</script>
<template>
  <div class="about-links-block">
    <section class="block" aria-labelledby="about-downloads-title">
      <h3 id="about-downloads-title" class="block-title">{{ t('settings.downloadsTitle') }}</h3>
      <p v-if="state === 'loading'" class="state">{{ t('common.loading') }}</p>
      <p v-else-if="state === 'failed'" class="state">{{ t('settings.downloadsFailed') }}</p>
      <p v-else-if="!rows.length" class="state">{{ t('settings.downloadsEmpty') }}</p>
      <div v-if="rows.length" class="rows">
        <div v-for="d in rows" :key="d.platform" class="row" :data-platform="d.platform">
          <div class="row-name"><span class="platform">{{ LABEL[d.platform] }}</span><span v-if="d.platform === thisPlatform" class="chip chip-brand">{{ t('settings.downloadsThisDevice') }}</span><span class="version">v{{ d.version }}</span></div>
          <div class="row-actions"><button v-for="p in d.packages" :key="p.url" type="button" class="btn btn-sm" @click="open(p.url)">{{ t(PKG_KEY[p.kind]) }}</button></div>
        </div>
      </div>
      <p class="more-links"><a href="javascript:void 0" @click="open(REPO_URL)">{{ t('settings.projectHome') }}</a><a href="javascript:void 0" @click="open(RELEASES_URL)">{{ t('settings.downloadsAll') }}</a></p>
    </section>
    <section class="block" aria-labelledby="about-community-title">
      <h3 id="about-community-title" class="block-title">{{ t('settings.diagnosticsTitle') }}</h3>
      <DiagnosticsPanel />
    </section>
  </div>
</template>
<style scoped>
.about-links-block {
  display: flex;
  flex-direction: column;
  gap: var(--space-6);
  margin: var(--space-2) 0 var(--space-6);
}
.block-title {
  margin: 0 0 var(--space-2);
  font-size: var(--fs-sm, 13px);
  font-weight: 600;
  color: var(--text-3);
}
.rows {
  border: 1px solid var(--border);
  border-radius: var(--radius);
  overflow: hidden;
}
.row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-4);
  min-height: 52px;
  padding: var(--space-2) var(--space-4);
}
.row + .row {
  border-top: 1px solid var(--border);
}
.row-name {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
.platform {
  font-weight: 500;
}
.version {
  font-size: var(--fs-sm, 13px);
  color: var(--text-3);
  font-variant-numeric: tabular-nums;
}
.chip {
  padding: 0 var(--space-2);
  border-radius: var(--radius-pill);
  background: var(--surface-2);
  color: var(--text-2);
  font-size: var(--fs-xs, 12px);
  line-height: 20px;
}
.chip-brand {
  background: var(--brand-soft);
  color: var(--brand);
}
.row-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
.size {
  color: var(--text-3);
  font-variant-numeric: tabular-nums;
}
.state {
  margin: 0;
  padding: var(--space-4);
  border: 1px dashed var(--border);
  border-radius: var(--radius);
  color: var(--text-3);
  font-size: var(--fs-sm, 13px);
}
.more-links {
  display: flex;
  gap: var(--space-4);
  margin: var(--space-2) 0 0;
  font-size: var(--fs-sm, 13px);
}
.more-links a {
  color: var(--text-2);
}
.more-links a:hover {
  color: var(--brand);
}
.community {
  display: flex;
  align-items: center;
  gap: var(--space-4);
  padding: var(--space-4);
  border: 1px solid var(--border);
  border-radius: var(--radius);
}
.qr {
  flex-shrink: 0;
  width: 160px;
  height: 160px;
  display: grid;
  place-items: center;
  border-radius: var(--radius-sm);
  background: #fff; /* 二维码需要白底才能被识别, 深色模式也保持 */
  overflow: hidden;
}
.qr img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  display: block;
}
.community-copy {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}
.community-copy p {
  margin: 0;
  color: var(--text-2);
  font-size: var(--fs-sm, 13px);
}
.community-copy .wechat-line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-3);
  margin-top: var(--space-2);
}
.copy-id {
  flex-shrink: 0;
}
.group-name {
  font-weight: 600;
}
.community-copy .hint {
  color: var(--text-3);
  font-size: var(--fs-xs, 12px);
}
.skeleton {
  display: block;
  border-radius: var(--radius-sm);
}
.sk-name {
  width: 120px;
  height: 16px;
  margin-right: auto;
}
.sk-btn {
  width: 96px;
  height: 28px;
}
.sk-qr {
  width: 100%;
  height: 100%;
}
@media (max-width: 720px) {
  .row {
    padding: var(--space-3) var(--space-4);
  }
  .row-name,
  .row-actions {
    flex: 1 1 100%;
  }
  /* 手机: 按钮高度保持触控尺寸, 收窄左右留白, 同一系统的包尽量排在一行 */
  .row-actions .btn {
    padding: 0 var(--space-3);
    font-size: var(--fs-sm, 13px);
  }
  .size {
    display: none;
  }
  .community {
    flex-direction: column;
    align-items: flex-start;
  }
}
</style>
