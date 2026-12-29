<script setup lang="ts">
import { SITE_PRIVACY_URL } from '../services/siteLinks'
import { openExternal } from '../services/externalLinks'
import { askConfirm } from '../services/confirm'
import AppSelect from '../components/AppSelect.vue'
import { acquireBackupActivity, backupActivity } from '../services/backupActivity.ts'
import DriveConnectionsDialog from '../components/settings/DriveConnectionsDialog.vue'
import CloudBackupCard from '../components/settings/CloudBackupCard.vue'
import MigrationDialog from '../components/MigrationDialog.vue'
import AppModal from '../components/AppModal.vue'
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import SettingsHelp from '../components/settings/SettingsHelp.vue'
import { getStorage, isTauri } from '../storage'
import { useSettings } from '../stores/settings'
import { useLibrary } from '../stores/library'
import {
  exportBackup,
  exportBackupToFile,
  prepareBackup,
  prepareBackupFromFile,
  backupExportSummary,
  type PreparedBackup,
  type MigrationOptions,
  type MigrationResult,
  LIBRARY_ARCHIVE_EXTENSION,
} from '../services/backup'
import { prepareWebdavRestore, testWebdav, verifyWebdav, WebdavConnectError, type WebdavDraft } from '../services/webdav'
import { detectProvider, displayHost, providerOf, WEBDAV_PROVIDERS, type WebdavProviderId } from '../services/webdavProviders'
import { requestAutoSync, syncConfigured, syncNow, syncState, waitForSync } from '../services/sync'
import type { SyncResult } from '../services/sync/types'
import AboutLinks from '../components/settings/AboutLinks.vue'
import FeedbackDialog from '../components/FeedbackDialog.vue'
import { fetchRemote } from '../services/net'
import { toast } from '../services/toast'
import { errorText, redactUrls } from '../services/errorText'
import {
  CURRENT_VERSION, RELEASES_URL, REPO_URL, ISSUES_URL,
  checkUpdate, pickDownloads, canInAppInstall,
  downloadInstaller, installWithPrompt, downloadErrorMessage, openInstallPermission, installPermissionGranted, copyLink,
  type UpdateInfo, type DownloadOption,
} from '../services/updater'
import { t } from '../i18n'
import { bossKeyLabel, shortcutFromEvent, stealthSupported, STEALTH_BG_MIN, STEALTH_TEXT_MIN } from '../services/stealth'
import StealthColorPick from '../components/StealthColorPick.vue'
import { FONT_FAMILIES, resolveReaderColors } from '../services/readerTheme'
import { listSystemFonts } from '../services/fonts'
import { resolvedTheme } from '../services/appearance'
import { aiConfigured, providerById, chatStream } from '../services/ai'
import AiProviderPicker from '../components/settings/AiProviderPicker.vue'
import LocalModelPack from '../components/LocalModelPack.vue'
import LocalChatModels from '../components/LocalChatModels.vue'
import { LOCAL_AI_PROVIDER } from '../services/localChatCore'
import {
  paperAgentRuntimeAvailable,
  paperAgentEngineStatus,
  type PaperAgentEngine,
  type PaperAgentEngineStatus,
} from '../services/paperAgent.ts'

/** 设置首页「反馈问题或建议」 */
const feedbackOpen = ref(false)
const settings = useSettings()
const connectionsOpen = ref(false)

// ---- 摸鱼模式: 老板键用「点按后按下新组合键」录制, 格式与原生全局快捷键一致 ----
const stealthAvailable = stealthSupported()
/** 摸鱼颜色没设时色块显示的正文主题色 */
const stealthThemeColors = computed(() => resolveReaderColors(settings.readerPrefs.theme, resolvedTheme.value === 'dark'))
/** 摸鱼字体可选系统字体: 枚举要扫一遍字体目录, 用到下拉框时才取 (存的是系统字体时进页面就取, 好显示名字) */
const stealthSystemFonts = ref<string[]>([])
let stealthFontsLoading = false
async function loadStealthFonts() {
  if (!stealthAvailable || stealthSystemFonts.value.length || stealthFontsLoading) return
  stealthFontsLoading = true
  try {
    stealthSystemFonts.value = await listSystemFonts()
  } catch { /* 取不到就只列内置与自定义字体 */ } finally {
    stealthFontsLoading = false
  }
}
if (settings.stealth.fontFamily.startsWith('"')) void loadStealthFonts()
const recording = ref(false)
function onRecordKey(e: KeyboardEvent) {
  e.preventDefault()
  e.stopPropagation()
  if (e.key === 'Escape' && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) {
    stopRecording()
    return
  }
  const key = shortcutFromEvent(e)
  if (!key) {
    // 只按了修饰键: 等后面的键; 按了不能用的键: 说明要怎样的组合, 继续录制
    if (!['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock'].includes(e.key)) toast(t('stealth.bossKeyNeedMod'))
    return
  }
  settings.stealth.bossKey = key
  stopRecording()
  toast(t('stealth.bossKeySaved', { key: bossKeyLabel(key) }))
}
function startRecording() {
  recording.value = true
  window.addEventListener('keydown', onRecordKey, true)
}
function stopRecording() {
  recording.value = false
  window.removeEventListener('keydown', onRecordKey, true)
}
onBeforeUnmount(stopRecording)
const isAndroid = /Android/i.test(navigator.userAgent)
const library = useLibrary()

const storageKind = ref('')
const localBusy = ref('')
const busy = computed({get:()=>localBusy.value || (backupActivity.kind ? t('cloudBackup.operationBusy') : ''),set:(value:string)=>{localBusy.value=value}})
/** busy 提示显示在哪张卡片: WebDAV 操作在「备份与同步」, 本地导入导出在「数据」 */
const busyScope = ref<'dav' | 'local'>('local')
const backupInput = ref<HTMLInputElement>()
const preparedMigration = shallowRef<PreparedBackup>()
const migrationResult = shallowRef<MigrationResult>()
let releaseMigration:(()=>void)|undefined
let migrationDisposed=false
function closeMigration() { preparedMigration.value=undefined;migrationResult.value=undefined;releaseMigration?.();releaseMigration=undefined }
onBeforeUnmount(()=>{migrationDisposed=true;if(preparedMigration.value)closeMigration()})
async function previewMigration(prepare:(progress:(msg:string)=>void)=>Promise<PreparedBackup>) {
  const release=acquireBackupActivity('local');if(!release)return
  busyScope.value='local';busy.value=t('settings.readingBackup')
  try {await waitForSync();const prepared=await prepare(msg=>{busy.value=msg});if(migrationDisposed){release();return}preparedMigration.value=prepared;releaseMigration=release}
  catch(e){release();toast(failText('settings.restoreFailed',e),'error',6000)}
  finally{busy.value=''}
}
async function confirmMigration(options:MigrationOptions) {
  const prepared=preparedMigration.value;if(!prepared)return
  preparedMigration.value=undefined;busyScope.value='local';busy.value=t('settings.readingBackup')
  try {await waitForSync();migrationResult.value=await prepared.restore(options,msg=>{busy.value=msg});await library.refresh()}
  catch(e){toast(failText('settings.restoreFailed',e),'error',6000)}
  finally{busy.value='';releaseMigration?.();releaseMigration=undefined}
}

// ---- WebDAV 网盘 ----
// 未连接: 选服务商 → 填账号与 (应用) 密码 → 「连接」一次完成校验、保存、开自动同步与首次同步.
// 已连接: 折叠为状态卡; 「修改」重新展开表单 (草稿), 校验通过才写回 settings.
/** 地址与账号已从其他设备同步过来、但没带密码 (未开「同步密码与密钥」): 需要本机补填密码才能连接 */
const davNeedsPass = computed(() => !!settings.webdavUrl.trim() && !!settings.webdavUser && !settings.webdavPass)
const davConnected = computed(() => !!settings.webdavUrl.trim() && !davNeedsPass.value)
const davProviderId = computed(() => detectProvider(settings.webdavUrl, settings.webdavProvider))
const davProvider = computed(() => providerOf(davProviderId.value))
const davEditing = ref(false)
const davShowForm = computed(() => !davConnected.value || davEditing.value)
const davHasAddress = computed(() => !!settings.webdavUrl.trim())
const davDraft = reactive<WebdavDraft>({ provider: 'jianguoyun', address: '', user: '', pass: '' })
const draftProvider = computed(() => providerOf(davDraft.provider))
/** 连接进度: '' 空闲 / verify 校验中 / sync 首次同步中 */
const davStage = ref<'' | 'verify' | 'sync'>('')
const davError = ref('')
const davErrorKind = ref('')
const davInfo = ref<{ text: string; error: boolean } | null>(null)

/** 本地操作失败: 标题 + 能看懂的原因 (原始技术报错只进控制台) */
function failText(key: string, e: unknown): string {
  const detail = errorText(e, '')
  return detail ? t('common.errorDetail', { head: t(key), detail }) : t(key)
}
const davPassInput = ref<HTMLInputElement>()
/** 网页版直连服务商时要提醒跨域 (固定服务商经中转, 无需提醒) */
const davWebNote = computed(() => {
  if (isTauri()) return ''
  return draftProvider.value.relay ? t('webdav.relayNote') : t('webdav.corsNote')
})

function resetDavDraft() {
  // 已连接或待补密码时以 settings 为准预填 (同步可能刚改过这些字段)
  const connected = davHasAddress.value
  davDraft.provider = connected ? davProviderId.value : 'jianguoyun'
  davDraft.address = connected && !davProvider.value.url ? settings.webdavUrl : ''
  davDraft.user = connected ? settings.webdavUser : ''
  davDraft.pass = connected ? settings.webdavPass : ''
  davError.value = ''
  davErrorKind.value = ''
}
resetDavDraft()

/** 未连接时先只列出服务商, 选中一个才展开表单 (渐进展开; 修改已有连接时直接展开) */
const davPicked = ref(davNeedsPass.value)

// 同步过程中 WebDAV 配置可能被其他设备的设置改写: 不在编辑 / 连接中时, 让表单跟上 settings
watch(() => [settings.webdavUrl, settings.webdavUser, settings.webdavPass, settings.webdavProvider], () => {
  if (davEditing.value || davStage.value) return
  resetDavDraft()
  davPicked.value = davNeedsPass.value
})

async function pickDavProvider(id: WebdavProviderId) {
  if (davStage.value) return
  const first = !davPicked.value
  davDraft.provider = id
  davPicked.value = true
  davError.value = ''
  davErrorKind.value = ''
  if (first) {
    await nextTick()
    document.getElementById(providerOf(id).url ? 'dav-user' : 'dav-address')?.focus({ preventScroll: true })
  }
}

// 改了表单就清掉上次的错误提示
watch(() => [davDraft.address, davDraft.user, davDraft.pass], () => {
  if (!davStage.value) { davError.value = ''; davErrorKind.value = '' }
})

async function startDavEdit() {
  if ((settings.webdavSyncAuto || settings.cloudBackup.enabled && settings.cloudBackup.useSync) && !await askConfirm(t('drive.editWarning'))) return
  resetDavDraft()
  davEditing.value = true
  davPicked.value = true
  davInfo.value = null
}

function cancelDavEdit() {
  if (davStage.value) return
  davEditing.value = false
  davPicked.value = davNeedsPass.value
  resetDavDraft()
}

async function openExternalUrl(url: string) {
  try {
    await openExternal(url)
  } catch {
    toast(t('update.cannotOpenLink'), 'error')
  }
}

const davStageText = computed(() => {
  if (davStage.value === 'verify') return t('webdav.verifying')
  if (davStage.value === 'sync') return syncState.message || t('webdav.firstSync')
  return ''
})

async function connectWebdav() {
  if (davStage.value) return
  davError.value = ''
  davErrorKind.value = ''
  davStage.value = 'verify'
  let url: string
  try {
    url = await verifyWebdav(davDraft)
  } catch (e: any) {
    davStage.value = ''
    davError.value = errorText(e, t('common.unknownError'))
    davErrorKind.value = e instanceof WebdavConnectError ? e.kind : ''
    if (davErrorKind.value === 'auth') {
      await nextTick()
      davPassInput.value?.select()
    }
    return
  }
  await waitForSync()
  settings.webdavSyncAuto = false
  settings.webdavProvider = davDraft.provider
  settings.webdavUrl = url
  settings.webdavUser = davDraft.user.trim()
  settings.webdavPass = davDraft.pass
  settings.webdavSyncAuto = false
  davStage.value = ''
  davEditing.value = false
  davPicked.value = false
  toast(t('webdav.connectedToast', { name: t('webdav.provider.'+davDraft.provider) }), 'success')
}

const showDavDisconnect = ref(false)
const davDisconnectCancel = ref<HTMLButtonElement>()

async function openDavDisconnect() {
  showDavDisconnect.value = true
  await nextTick()
  davDisconnectCancel.value?.focus()
}

async function confirmDavDisconnect() {
  // 正在同步时等它结束, 免得半路换掉配置
  await waitForSync()
  settings.webdavUrl = ''
  settings.webdavUser = ''
  settings.webdavPass = ''
  settings.webdavProvider = ''
  showDavDisconnect.value = false
  davEditing.value = false
  davPicked.value = false
  davInfo.value = null
  resetDavDraft()
  toast(t('webdav.disconnected'), 'success')
}

async function davTest() {
  busyScope.value = 'dav'
  busy.value = t('webdav.testing')
  davInfo.value = null
  try {
    const info = await testWebdav()
    davInfo.value = {
      error: false,
      text: info
        ? t('webdav.testOk', { size: (info.size / 1024 / 1024).toFixed(1), date: info.modified.slice(0, 22) })
        : t('webdav.testOkEmpty'),
    }
  } catch (e: any) {
    davInfo.value = { error: true, text: errorText(e, t('webdav.err.network')) }
  } finally {
    busy.value = ''
  }
}

async function davRestore() {
  const release=acquireBackupActivity('local');if(!release)return
  busyScope.value = 'dav'
  busy.value = t('webdav.connectingCloud')
  davInfo.value = null
  try {
    await waitForSync()
    const prepared = await prepareWebdavRestore(msg => (busy.value = msg))
    if(migrationDisposed){release();return}
    preparedMigration.value=prepared;releaseMigration=release
  } catch (e: any) {
    toast(errorText(e, t('settings.restoreFailed')), 'error', 6000)
  } finally {
    if(!preparedMigration.value)release()
    busy.value = ''
  }
}

const DAV_PROVIDER_ICONS: Record<WebdavProviderId, string> = {
  // 云
  jianguoyun: 'M7 18a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 8.5a4.75 4.75 0 0 1-.25 9.5H7z',
  koofr: 'M7 18a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 8.5a4.75 4.75 0 0 1-.25 9.5H7z',
  // 服务器
  selfhosted: 'M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v4a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 9.5v-4zm0 9A1.5 1.5 0 0 1 5.5 13h13a1.5 1.5 0 0 1 1.5 1.5v4a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5v-4zM8 7.5h.01M8 16.5h.01',
  // 链接
  other: 'M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1',
}

// ---- 多端同步 ----
// WebDAV 配置变化时更新同步状态
const syncReady = computed(() => {
  void settings.webdavUrl
  try {
    return syncConfigured()
  } catch {
    return false
  }
})
const syncTargetNames = computed(() => {
  const names: string[] = []
  if (davConnected.value) names.push(t(`webdav.provider.${davProviderId.value}`))
  return names.join(t('sync.targetSep'))
})
const syncNowTick = ref(Date.now())
const syncTicker = window.setInterval(() => (syncNowTick.value = Date.now()), 30_000)
onBeforeUnmount(() => window.clearInterval(syncTicker))

function formatSyncTime(at: number, now: number): string {
  const locale = settings.language === 'en' ? 'en' : 'zh-CN'
  const diff = now - at
  if (diff < 60_000) return t('sync.justNow')
  if (diff < 3_600_000) {
    return new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(-Math.floor(diff / 60_000), 'minute')
  }
  const then = new Date(at)
  const sameDay = then.toDateString() === new Date(now).toDateString()
  return new Intl.DateTimeFormat(locale, sameDay
    ? { hour: '2-digit', minute: '2-digit' }
    : { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(then)
}

const syncStatus = computed(() => {
  if (syncState.running) return { text: syncState.message || t('sync.running'), error: false }
  if (syncState.lastError) return { text: syncState.lastError, error: true }
  // 没有同步目标时提示去登录或填 WebDAV (不算错误)
  if (!syncReady.value) return { text: t('sync.err.notConfigured'), error: false }
  if (syncState.lastSyncAt) {
    return { text: t('sync.lastAt', { time: formatSyncTime(syncState.lastSyncAt, syncNowTick.value) }), error: false }
  }
  return { text: t('sync.never'), error: false }
})

function syncResultText(r: SyncResult): string {
  let msg = t('sync.done', { applied: r.applied, downloaded: r.downloadedBooks, uploaded: r.uploadedFiles })
  if (r.pendingBooks > 0) msg += t('sync.pending', { pending: r.pendingBooks })
  if (r.settingsApplied) msg += t('sync.settingsAppliedSuffix', { n: r.settingsApplied })
  return msg
}

async function doSyncNow() {
  if (syncState.running) return
  try {
    const r = await syncNow()
    toast(syncResultText(r), 'success', r.pendingBooks > 0 ? 6000 : 4000)
  } catch (e: any) {
    toast(errorText(e, t('sync.failed')), 'error', 6000)
  }
}

// ---- 设置同步: 密码与密钥需显式确认才开启 ----
const showSecretsConfirm = ref(false)
const secretsCancelBtn = ref<HTMLButtonElement>()

async function onSecretsToggle(e: Event) {
  const input = e.target as HTMLInputElement
  if (!input.checked) {
    settings.syncSecrets = false
    return
  }
  // 先复原开关, 确认后才真正打开
  input.checked = false
  showSecretsConfirm.value = true
  await nextTick()
  secretsCancelBtn.value?.focus()
}

function confirmSecrets() {
  settings.syncSecrets = true
  showSecretsConfirm.value = false
  requestAutoSync('settings')
}

// 打开「同步设置」后尽快同步一次 (遵循自动同步开关)
watch(() => settings.syncSettings, on => {
  if (on) requestAutoSync('settings')
})

// ---- 分区导航: 左侧分类, 右侧当前内容; URL 支持深链与历史导航 ----
const navSections = computed(() => [
  { id: 'sync', label: t('settings.dataManagement') },
  { id: 'general', label: t('settings.general') },
  { id: 'features', label: t('settings.features') },
  { id: 'reading', label: t('settings.navReading') },
  { id: 'ai', label: t('settings.aiTitle') },
  ...(settings.features.papers && paperAgentRuntimeAvailable() ? [{ id: 'agents', label: t('settings.paperAgentsTitle') }] : []),
  { id: 'network', label: t('settings.network') },
  { id: 'about', label: t('settings.about') },
])
const route = useRoute()
const router = useRouter()
const activeSection = computed(() => {
  const requested = route.query.section ?? route.query.page
  const selected = requested === 'data' ? 'sync' : requested
  return typeof selected === 'string' && navSections.value.some(section => section.id === selected) ? selected : 'sync'
})
const dataTabs = computed(() => [
  { id: 'sync', label: t('settings.deviceSync'), panel: 'data-panel-sync' },
  { id: 'backup', label: t('settings.dataBackupRestore'), panel: 'data-panel-backup' },
  { id: 'storage', label: t('settings.localStorage'), panel: 'settings-data' },
])
const dataTab = computed(() => {
  const tab = route.query.dataTab
  if (typeof tab === 'string' && dataTabs.value.some(item => item.id === tab)) return tab
  return (route.query.section ?? route.query.page) === 'data' ? 'storage' : 'sync'
})
function selectDataTab(id: string) {
  void router.push({ query: { ...route.query, section: 'sync', page: phone.value ? 'sync' : undefined, dataTab: id } })
}
function onDataTabKey(event: KeyboardEvent, id: string) {
  const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End']
  if (!keys.includes(event.key)) return
  event.preventDefault()
  const tabs = dataTabs.value, at = tabs.findIndex(tab => tab.id === id)
  const index = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (at + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length
  selectDataTab(tabs[index].id)
  nextTick(() => rootEl.value?.querySelector<HTMLElement>('#data-tab-' + tabs[index].id)?.focus())
}
const rootEl = ref<HTMLElement>()
let scroller: HTMLElement | null = null

async function jumpTo(id: string) {
  if (!navSections.value.some(section => section.id === id)) return
  if (id === 'agents') setAgentsOpen(true)
  await router.push({ query: { ...route.query, page: undefined, section: id } })
  await nextTick()
  rootEl.value?.querySelector<HTMLElement>(`#settings-${id} h2`)?.focus({ preventScroll: true })
}
watch(activeSection, () => nextTick(() => {
  if (!phone.value) scroller?.scrollTo({ top: 0 })
}))

// ---- 手机 (≤720px): 分组列表 + 二级页; 二级页就是下面的各分区, 由 ?page= 驱动, 系统返回键退回列表 ----
const phone = ref(false)
const phonePage = computed(() => {
  const requested = route.query.page
  const page = requested === 'data' ? 'sync' : requested
  return phone.value && typeof page === 'string' && navSections.value.some(s => s.id === page) ? page : ''
})
const phonePageTitle = computed(() => navSections.value.find(s => s.id === phonePage.value)?.label ?? '')
const showSection = (id: string) => phone.value ? phonePage.value === id : activeSection.value === id
function openPhonePage(id: string) {
  if (id === 'agents') setAgentsOpen(true)
  void router.push({ query: { ...route.query, page: id } })
}
function closePhonePage() {
  if (window.history.state?.back) router.back()
  else void router.replace({ query: {} })
}
watch(phonePage, () => nextTick(() => scroller?.scrollTo({ top: 0 })))

const phoneSheet = ref<'' | 'appearance' | 'language' | 'goal' | 'pdf' | 'backup'>('')
const appearanceLabel = computed(() => t(APPEARANCE_OPTIONS.find(o => o.value === settings.appearance)?.labelKey ?? 'settings.appearanceSystem'))
const GOAL_PRESETS = [0, 10, 15, 20, 30, 45, 60, 90, 120]
const goalOptions = computed(() => [...new Set([...GOAL_PRESETS, settings.dailyGoalMinutes])].sort((a, b) => a - b))
const aiProviderLabel = computed(() => t(`aiProvider.${aiPreset.value.id}`))
const proxyValue = computed(() => (isTauri() ? settings.httpProxy : settings.corsProxy) ? t('settings.proxyOn') : t('settings.proxyOff'))
function pickSheet(run: () => void) {
  run()
  phoneSheet.value = ''
}
async function sheetThen(run: () => unknown) {
  phoneSheet.value = ''
  await nextTick()
  await run()
}
async function resetTypographyConfirmed() {
  if (!(await askConfirm(t('settings.resetTypographyConfirm')))) return
  settings.resetReader()
  toast(t('settings.resetDone'), 'success')
}

onMounted(() => {
  scroller = rootEl.value?.closest<HTMLElement>('.main') ?? null
  if (activeSection.value === 'agents') setAgentsOpen(true)
  const requested = route.query.section
  const section = requested === 'data' ? 'sync' : requested
  if (phone.value && typeof section === 'string' && navSections.value.some(s => s.id === section)) {
    void router.replace({ query: { ...route.query, section: undefined, page: section, dataTab: requested === 'data' ? 'storage' : route.query.dataTab } })
  }
})
onBeforeUnmount(() => { scroller = null })

// ---- 代理配置 (桌面端) ----
const PROXY_SCHEMES: Array<{ label?: string; labelKey?: string; value: string }> = [
  { labelKey: 'settings.proxyNone', value: '' },
  { label: 'HTTP', value: 'http' },
  { label: 'HTTPS', value: 'https' },
  { label: 'SOCKS5', value: 'socks5' },
  { labelKey: 'settings.proxySocks5h', value: 'socks5h' },
  { label: 'SOCKS4', value: 'socks4' },
]

const proxy = reactive({ scheme: '', host: '127.0.0.1', port: '7890', username: '', password: '' })

function parseProxyUrl(raw: string) {
  const m = raw.trim().match(
    /^(https?|socks5h?|socks4a?):\/\/(?:([^:@/]+)(?::([^@/]*))?@)?([^:/@]+)(?::(\d+))?$/i)
  if (!m) return
  proxy.scheme = m[1].toLowerCase()
  proxy.username = m[2] ? decodeURIComponent(m[2]) : ''
  proxy.password = m[3] ? decodeURIComponent(m[3]) : ''
  proxy.host = m[4]
  proxy.port = m[5] ?? ''
}

function composeProxyUrl(): string {
  if (!proxy.scheme || !proxy.host.trim()) return ''
  const auth = proxy.username
    ? `${encodeURIComponent(proxy.username)}${proxy.password ? ':' + encodeURIComponent(proxy.password) : ''}@`
    : ''
  const port = proxy.port.trim() ? `:${proxy.port.trim()}` : ''
  return `${proxy.scheme}://${auth}${proxy.host.trim()}${port}`
}

watch(proxy, () => {
  settings.httpProxy = composeProxyUrl()
})

// ---- 代理连通性测试 ----
const testing = ref(false)
const testResult = ref('')

async function testProxy() {
  testing.value = true
  testResult.value = ''
  const start = performance.now()
  try {
    await fetchRemote('https://www.google.com/generate_204')
    testResult.value = t('settings.proxyOk', { ms: Math.round(performance.now() - start) })
  } catch (e: any) {
    testResult.value = `❌ ${errorText(e, t('settings.connectionFailed'))}`
  } finally {
    testing.value = false
  }
}

onMounted(async () => {
  parseProxyUrl(settings.httpProxy)
  doCheckUpdate(false)
  const storage = await getStorage()
  storageKind.value = storage.kind
  await refreshPaperAgentStatuses()
})

// ---- AI 助手 ----
const aiTesting = ref(false)
const aiTestResult = ref('')

function onAiProviderChange() {
  const preset = providerById(settings.aiProvider)
  if (preset.id !== 'custom') {
    settings.aiBaseUrl = preset.baseUrl
    // 本机模型: 用哪一档由模型列表 (LocalChatModels) 按已下载的情况填
    settings.aiModel = preset.defaultModel
  }
  aiTestResult.value = ''
}

/** 预设服务商的接口地址已自动填好, 默认收起; 自定义或改过时展开 */
const aiBaseUrlOpen = ref(false)
const aiShowBaseUrl = computed(() => {
  const preset = providerById(settings.aiProvider)
  return aiBaseUrlOpen.value || preset.id === 'custom' || !settings.aiBaseUrl || settings.aiBaseUrl !== preset.baseUrl
})

const aiPreset = computed(() => providerById(settings.aiProvider))
/** 「本机模型」: 没有地址 / Key / 模型名可填, 换成按设备分档的模型列表 */
const aiLocal = computed(() => settings.aiProvider === LOCAL_AI_PROVIDER)
const aiNeedsKey = computed(() => aiPreset.value.needsKey || aiPreset.value.id === 'custom')
const aiDocsUrl = computed(() => providerById(settings.aiProvider).docsUrl ?? '')

const paperAgentEngines: Array<{ id: PaperAgentEngine; label: string }> = [
  { id: 'pi', label: 'Pi Agent' },
  { id: 'codex', label: 'Codex' },
  { id: 'claude', label: 'Claude Code' },
]
const paperAgentStatuses = ref<Record<PaperAgentEngine, PaperAgentEngineStatus | null>>({
  codex: null, claude: null, pi: null,
})
const checkingPaperAgents = ref(false)

/** 论文 Agent 分区默认收起 (多数人用默认引擎即可); 展开状态记在本机, 读写失败就当收起 */
const AGENTS_OPEN_KEY = 'bookisland-settings-agents-open'
function readAgentsOpen(): boolean {
  try {
    return localStorage.getItem(AGENTS_OPEN_KEY) === '1'
  } catch {
    return false
  }
}
const agentsOpen = ref(readAgentsOpen())
function setAgentsOpen(open: boolean) {
  agentsOpen.value = open
  try {
    if (open) localStorage.setItem(AGENTS_OPEN_KEY, '1')
    else localStorage.removeItem(AGENTS_OPEN_KEY)
  } catch { /* 隐私模式等: 只在本次会话里生效 */ }
}

type AgentState = 'ready' | 'unavailable' | 'checking' | 'unknown'
function paperAgentState(engine: PaperAgentEngine): AgentState {
  const status = paperAgentStatuses.value[engine]
  if (status) return status.compatible && status.authenticated ? 'ready' : 'unavailable'
  return checkingPaperAgents.value ? 'checking' : 'unknown'
}
const AGENT_STATE_KEYS: Record<AgentState, string> = {
  ready: 'settings.paperAgentsReady',
  unavailable: 'settings.paperAgentsUnavailable',
  checking: 'settings.testing',
  unknown: 'settings.paperAgentsUnchecked',
}
/** 原生层的不可用原因是英文诊断; 最常见的「没装」换成本地化说明和下一步 */
function paperAgentReason(id: PaperAgentEngine): string {
  const status = paperAgentStatuses.value[id]
  if (!status) return ''
  if (!status.found && /executable not found/i.test(status.reason)) return t('settings.paperAgentsNotFound')
  return status.reason
}
/** 收起时标题行右侧的摘要: 当前引擎 + 状态 */
const agentsSummary = computed(() => {
  const id = settings.paperAgentEngine
  const state = paperAgentState(id)
  return {
    label: paperAgentEngines.find(e => e.id === id)?.label ?? id,
    state,
    text: t(AGENT_STATE_KEYS[state]),
    reason: state === 'unavailable' ? paperAgentReason(id) : '',
  }
})

async function refreshPaperAgentStatuses() {
  if (!paperAgentRuntimeAvailable() || checkingPaperAgents.value) return
  checkingPaperAgents.value = true
  try {
    const entries = await Promise.all(paperAgentEngines.map(async ({ id }) => [
      id,
      await paperAgentEngineStatus(id, settings.paperAgentExecutables[id] || undefined),
    ] as const))
    paperAgentStatuses.value = Object.fromEntries(entries) as Record<PaperAgentEngine, PaperAgentEngineStatus>
  } finally {
    checkingPaperAgents.value = false
  }
}

async function choosePaperAgentExecutable(engine: PaperAgentEngine) {
  const { open } = await import('@tauri-apps/plugin-dialog')
  const picked = await open({
    directory: false,
    multiple: false,
    title: t('settings.paperAgentsBrowseTitle'),
  })
  if (typeof picked !== 'string') return
  settings.paperAgentExecutables[engine] = picked
  await refreshPaperAgentStatuses()
}

async function testAi() {
  if (aiTesting.value) return
  aiTesting.value = true
  aiTestResult.value = ''
  const started = performance.now()
  try {
    let got = ''
    const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error(aiLocal.value ? 'timeout 90s' : 'timeout 20s')), aiLocal.value ? 90000 : 20000))
    await Promise.race([
      (async () => {
        for await (const delta of chatStream([{ role: 'user', content: '请回复: OK' }])) {
          got += delta
          if (got.length >= 2) break
        }
      })(),
      timeout,
    ])
    aiTestResult.value = `✅ ${t('settings.aiTestOk', { ms: Math.round(performance.now() - started), reply: got.slice(0, 20) })}`
  } catch (e: any) {
    aiTestResult.value = `❌ ${redactUrls(String(e?.message ?? e))}`
  } finally {
    aiTesting.value = false
  }
}

// ---- 版本与更新 ----
const updateInfo = ref<UpdateInfo | null>(null)
const checking = ref(false)
const checkError = ref('')
/** 手动检查过才显示"已是最新", 静默检查只在有新版时提示 */
const checkedManually = ref(false)
const downloads = computed(() => updateInfo.value ? pickDownloads(updateInfo.value.assets) : [])

async function doCheckUpdate(manual = true) {
  if (checking.value) return
  checking.value = true
  checkError.value = ''
  if (manual) checkedManually.value = true
  try {
    updateInfo.value = await checkUpdate(manual)
  } catch (e: any) {
    if (manual) checkError.value = errorText(e, t('update.checkFailed'))
  } finally {
    checking.value = false
  }
}

const fmtSize = (bytes: number) => `${(bytes / 1048576).toFixed(0)} MB`

async function download(url: string) {
  try {
    await openExternal(url)
    return true
  } catch {
    toast(t('update.cannotOpenLink'), 'error')
    return false
  }
}

// ---- 应用内下载安装 (桌面端与安卓应用, 走已配置的网络代理) ----
const installing = ref('')
const installedPath = ref('')
/** 安卓应用: 安装包存在应用缓存里, 不展示路径, 只给「安装」按钮 */
const isAndroidApp = isTauri() && isAndroid
/** 安卓: 等用户允许书屿安装应用 (从设置页回来时重新判断) */
const needsInstallPermission = ref(false)
const refreshInstallPermission = () => {
  if (needsInstallPermission.value && document.visibilityState !== 'hidden') {
    needsInstallPermission.value = !installPermissionGranted()
  }
}
document.addEventListener('visibilitychange', refreshInstallPermission)
onBeforeUnmount(() => document.removeEventListener('visibilitychange', refreshInstallPermission))

async function downloadOption(d: DownloadOption) {
  if (!canInAppInstall()) {
    if (await download(d.url)) toast(t('update.browserDownloadStarted'), 'success')
    return
  }
  if (installing.value) return
  installing.value = t('common.connecting')
  installedPath.value = ''
  needsInstallPermission.value = false
  try {
    const fileName = decodeURIComponent(d.url.split('/').pop() ?? 'BookIsland-installer')
    installedPath.value = await downloadInstaller(d.url, fileName, p => {
      installing.value = p.fraction != null
        ? t('update.downloadingPct', { pct: (p.fraction * 100).toFixed(0), received: p.receivedMB, total: p.totalMB })
        : t('update.downloadingMB', { received: p.receivedMB })
    })
  } catch (e) {
    toast(downloadErrorMessage(e), 'error', 10_000, { label: t('update.retry'), run: () => { void downloadOption(d) } })
    return
  } finally {
    installing.value = ''
  }
  await installDownloaded()
}

async function installDownloaded() {
  if (!installedPath.value) return
  try {
    await installWithPrompt(installedPath.value)
    // 已打开安装 (或回到前台后由 App 自动接着装); 没开权限时卡片上留一个「去开启」
    needsInstallPermission.value = !installPermissionGranted()
  } catch (e: any) {
    installedPath.value = ''
    needsInstallPermission.value = false
    toast(errorText(e, t('update.openFailed')), 'error', 6000)
  }
}

async function doCopyLink(url: string) {
  const ok = await copyLink(url)
  toast(ok ? t('update.linkCopied') : t('common.copyFailed'), ok ? 'success' : 'error')
}

// ---- 存储位置 (桌面端) ----
const migrating = ref('')

async function changeLibraryRoot() {
  const { open } = await import('@tauri-apps/plugin-dialog')
  const picked = await open({ directory: true, title: t('settings.pickLibraryFolder') })
  if (typeof picked !== 'string') return
  const { hasLibraryAt, migrateLibraryTo } = await import('../storage/tauri')

  try {
    if (await hasLibraryAt(picked)) {
      if (!(await askConfirm(t('settings.useExistingLibrary', { path: picked })))) return
    } else {
      if (!(await askConfirm(t('settings.migrateConfirm', { path: picked })))) return
      migrating.value = t('settings.preparingMigration')
      await migrateLibraryTo(picked, msg => (migrating.value = msg))
    }
    settings.libraryRoot = picked
    // 设置持久化有 300ms 防抖, 直接落盘后重载
    localStorage.setItem('bookisland-settings', JSON.stringify(settings.$state))
    toast(t('settings.locationSwitched'), 'success')
    setTimeout(() => location.reload(), 800)
  } catch (e: any) {
    migrating.value = ''
    toast(failText('settings.switchFailed', e), 'error', 6000)
  }
}

async function resetLibraryRoot() {
  if (!(await askConfirm(t('settings.resetLocationConfirm')))) return
  settings.libraryRoot = ''
  localStorage.setItem('bookisland-settings', JSON.stringify(settings.$state))
  setTimeout(() => location.reload(), 300)
}

async function doExport() {
  const release=acquireBackupActivity('local');if(!release)return
  busyScope.value = 'local'
  busy.value = t('settings.preparingExport')
  try {
    await waitForSync()
    const summary=await backupExportSummary()
    if(summary.omitted && !await askConfirm(t('migration.exportOmittedConfirm',{n:summary.omitted})))return
    const fileName = `bookisland-library-${new Date().toISOString().slice(0, 10)}${LIBRARY_ARCHIVE_EXTENSION}`
    if (isTauri() && !isAndroid) {
      // 桌面: 先选保存位置, 再由原生层流式写包 (书不经 WebView, 大书库不爆内存)
      const { save } = await import('@tauri-apps/plugin-dialog')
      const dest = await save({ defaultPath: fileName, filters: [{ name: 'BookIsland', extensions: ['zip'] }] })
      if (!dest) return
      await exportBackupToFile(dest, msg => (busy.value = msg))
    } else {
      const blob = await exportBackup(msg => (busy.value = msg))
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = fileName
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 1000)
    }
    toast(t('migration.exportDone',{books:summary.books,omitted:summary.omitted}), 'success',6000)
  } catch (e: any) {
    toast(failText('settings.exportFailed', e), 'error', 5000)
  } finally {
    release()
    busy.value = ''
  }
}

/** 桌面: 用系统对话框拿到路径, 由原生层读包 (书不经 WebView); 网页 / App: 文件选择框 */
async function pickBackup() {
  if (!isTauri() || isAndroid) {
    backupInput.value?.click()
    return
  }
  const { open } = await import('@tauri-apps/plugin-dialog')
  const src = await open({ multiple: false, directory: false, filters: [{ name: 'BookIsland', extensions: ['zip', 'bookisland'] }] })
  if (typeof src === 'string') await previewMigration(msg => prepareBackupFromFile(src, msg))
}

async function doImport(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  await previewMigration(msg => prepareBackup(file, msg))
}


const APPEARANCE_OPTIONS = [
  { value: 'system', labelKey: 'settings.appearanceSystem', icon: 'M4 5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5zm4 16h8m-4-5v5' },
  { value: 'light', labelKey: 'settings.appearanceLight', icon: 'M12 3v2m0 14v2M5.6 5.6l1.4 1.4m10 10 1.4 1.4M3 12h2m14 0h2M5.6 18.4l1.4-1.4m10-10 1.4-1.4M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z' },
  { value: 'dark', labelKey: 'settings.appearanceDark', icon: 'M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z' },
] as const
</script>

<template>
  <div ref="rootEl" class="settings" :class="{ 'phone-sub': !!phonePage, 'settings--desktop': !phone }">
    <template v-if="!phone">
      <h1>{{ t('settings.title') }}</h1>

      <nav class="settings-nav" :aria-label="t('settings.navLabel')">
        <button
          v-for="s in navSections"
          :key="s.id"
          type="button"
          class="nav-chip"
          :class="{ active: activeSection === s.id }"
          :aria-current="activeSection === s.id ? 'true' : undefined"
          :data-section="s.id"
          :aria-controls="`settings-${s.id}`"
          @click="jumpTo(s.id)"
        >{{ s.label }}</button>
      </nav>
    </template>

    <!-- 手机二级页: 顶部返回栏 -->
    <nav v-else-if="phonePage" class="pl-navbar" :aria-label="phonePageTitle">
      <button type="button" class="pl-back" @click="closePhonePage">
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="m15 6-6 6 6 6"/></svg>
        {{ t('settings.title') }}
      </button>
      <span class="pl-navtitle">{{ phonePageTitle }}</span>
    </nav>

    <!-- 手机设置首页: 备份与同步入口 + 分组列表 -->
    <div v-else class="phone-settings">
      <h1>{{ t('settings.title') }}</h1>

      <button type="button" class="pl-account" @click="openPhonePage('sync')">
        <span class="pl-avatar" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M7 18a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 8.5a4.75 4.75 0 0 1-.25 9.5H7z"/><path d="m9.5 13.5 2 2 3.5-4"/></svg>
        </span>
        <span class="pl-text">
          <span class="pl-account-title">{{ t('settings.dataManagement') }}</span>
          <span class="pl-account-sub" :class="{ error: syncStatus.error }">
            <span v-if="syncReady && !syncStatus.error" class="pl-dot" aria-hidden="true" />
            {{ syncReady ? syncStatus.text : t('settings.backupSyncEntryDesc') }}
          </span>
        </span>
        <span
          v-if="syncReady"
          class="pl-sync"
          role="button"
          tabindex="0"
          :class="{ spinning: syncState.running }"
          :aria-label="t('sync.now')"
          :title="t('sync.now')"
          @click.stop="doSyncNow"
          @keydown.enter.stop.prevent="doSyncNow"
        ><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12a8 8 0 0 1 14-5.3M20 12a8 8 0 0 1-14 5.3M18 3v4h-4M6 21v-4h4"/></svg></span>
        <template v-else><svg class="pl-chev" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="m9 6 6 6-6 6"/></svg></template>
      </button>

      <div class="pl-label">{{ t('settings.general') }}</div>
      <div class="pl-group">
        <button type="button" class="pl-row" @click="phoneSheet = 'appearance'">
          <span class="pl-ico tone-ink" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg></span>
          <span class="pl-text"><span class="pl-title">{{ t('settings.appearance') }}</span></span>
          <span class="pl-value">{{ appearanceLabel }}</span><svg class="pl-chev" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="m9 6 6 6-6 6"/></svg>
        </button>
        <button type="button" class="pl-row" @click="phoneSheet = 'language'">
          <span class="pl-ico tone-brand" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5h9M8.5 3v2M6 5c1 4 4 7 7 8M11 5c-1 4-4 7-7 8M13 21l4-9 4 9M14.5 18h5"/></svg></span>
          <span class="pl-text"><span class="pl-title">{{ t('settings.language') }}</span></span>
          <span class="pl-value">{{ settings.language === 'en' ? 'English' : '中文' }}</span><svg class="pl-chev" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="m9 6 6 6-6 6"/></svg>
        </button>
      </div>

      <div class="pl-label">{{ t('settings.navReading') }}</div>
      <div class="pl-group">
        <button type="button" class="pl-row" @click="phoneSheet = 'goal'">
          <span class="pl-ico tone-success" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM12 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2z"/></svg></span>
          <span class="pl-text"><span class="pl-title">{{ t('settings.dailyGoal') }}</span></span>
          <span class="pl-value">{{ settings.dailyGoalMinutes ? t('settings.goalMinutes', { m: settings.dailyGoalMinutes }) : t('stats.goalOff') }}</span><svg class="pl-chev" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="m9 6 6 6-6 6"/></svg>
        </button>
        <button type="button" class="pl-row" @click="phoneSheet = 'pdf'">
          <span class="pl-ico tone-danger" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h6"/></svg></span>
          <span class="pl-text"><span class="pl-title">{{ t('settings.pdfRenderer') }}</span><span class="pl-desc">{{ t('settings.pdfRendererDesc') }}</span></span>
          <span class="pl-value">{{ settings.pdf.renderer === 'pdfium' ? 'PDFium' : 'MuPDF' }}</span><svg class="pl-chev" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="m9 6 6 6-6 6"/></svg>
        </button>
        <button type="button" class="pl-row" @click="resetTypographyConfirmed">
          <span class="pl-ico tone-gray" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12a8 8 0 1 0 2.3-5.6M4 4v4h4"/></svg></span>
          <span class="pl-text"><span class="pl-title">{{ t('settings.resetTypography') }}</span><span class="pl-desc">{{ t('settings.resetTypographyDesc') }}</span></span>
        </button>
      </div>
      <p class="pl-foot">{{ t('settings.phoneTypographyHint') }}</p>

      <div class="pl-label">{{ t('settings.phoneAiGroup') }}</div>
      <div class="pl-group">
        <button type="button" class="pl-row" @click="openPhonePage('ai')">
          <span class="pl-ico tone-purple" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM18.5 16l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z"/></svg></span>
          <span class="pl-text"><span class="pl-title">{{ t('settings.aiTitle') }}</span></span>
          <span class="pl-value">{{ aiProviderLabel }}</span><svg class="pl-chev" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="m9 6 6 6-6 6"/></svg>
        </button>
        <button v-if="settings.features.papers && paperAgentRuntimeAvailable()" type="button" class="pl-row" @click="openPhonePage('agents')">
          <span class="pl-ico tone-gray" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5h16v11H4zM8 20h8M12 16v4M8 9l2 2-2 2M13 13h3"/></svg></span>
          <span class="pl-text"><span class="pl-title">{{ t('settings.paperAgentsTitle') }}</span></span>
          <span class="pl-value">{{ agentsSummary.label }}</span><svg class="pl-chev" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="m9 6 6 6-6 6"/></svg>
        </button>
      </div>

      <div class="pl-label">{{ t('settings.features') }}</div>
      <div class="pl-group">
        <label class="pl-row">
          <span class="pl-ico tone-warning" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/></svg></span>
          <span class="pl-text"><span class="pl-title">{{ t('settings.featurePapers') }}</span><span class="pl-desc">{{ t('settings.featurePapersDesc') }}</span></span>
          <span class="switch">
            <input v-model="settings.features.papers" type="checkbox" role="switch" :aria-label="t('settings.featurePapers')" :aria-checked="settings.features.papers" />
            <span class="switch-track" aria-hidden="true"></span>
          </span>
        </label>
<label class="pl-row">
          <span class="pl-ico tone-warning" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/></svg></span>
          <span class="pl-text"><span class="pl-title">{{ t('settings.featureBooklists') }}</span><span class="pl-desc">{{ t('settings.featureBooklistsDesc') }}</span></span>
          <span class="switch">
            <input v-model="settings.features.recommendedBooklists" type="checkbox" role="switch" :aria-label="t('settings.featureBooklists')" :aria-checked="settings.features.recommendedBooklists" />
            <span class="switch-track" aria-hidden="true"></span>
          </span>
        </label>
        <label class="pl-row">
          <span class="pl-ico tone-brand" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3l3 3-3 3M20 6H5M7 21l-3-3 3-3M4 18h15"/></svg></span>
          <span class="pl-text"><span class="pl-title">{{ t('settings.featureTransfer') }}</span><span class="pl-desc">{{ t('settings.featureTransferDesc') }}</span></span>
          <span class="switch">
            <input v-model="settings.features.transfer" type="checkbox" role="switch" :aria-label="t('settings.featureTransfer')" :aria-checked="settings.features.transfer" />
            <span class="switch-track" aria-hidden="true"></span>
          </span>
        </label>
        <router-link v-if="settings.features.transfer" to="/transfer" class="pl-row pl-sub">
          <span class="pl-text"><span class="pl-title">{{ t('transfer.settingsEntry') }}</span></span><svg class="pl-chev" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="m9 6 6 6-6 6"/></svg>
        </router-link>
      </div>
      <p class="pl-foot">{{ t('settings.featuresDesc') }}</p>

      <div class="pl-label">{{ t('settings.data') }}</div>
      <div class="pl-group">
        <button type="button" class="pl-row" @click="selectDataTab('backup')">
          <span class="pl-ico tone-brand" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7.5 12 3l9 4.5v9L12 21l-9-4.5zM3 7.5l9 4.5 9-4.5M12 12v9"/></svg></span>
          <span class="pl-text"><span class="pl-title">{{ t('settings.backupRestore') }}</span><span class="pl-desc">{{ t('settings.backupDesc') }}</span></span><svg class="pl-chev" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="m9 6 6 6-6 6"/></svg>
        </button>
        <button type="button" class="pl-row" @click="openPhonePage('data')">
          <span class="pl-ico tone-gray" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/></svg></span>
          <span class="pl-text"><span class="pl-title">{{ t('settings.storageBackend') }}</span><span class="pl-desc">{{ storageKind === 'filesystem' ? t('settings.storageDesktop') : t('settings.storageWeb') }}</span></span><svg class="pl-chev" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="m9 6 6 6-6 6"/></svg>
        </button>
        <button type="button" class="pl-row" @click="openPhonePage('network')">
          <span class="pl-ico tone-gray" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg></span>
          <span class="pl-text"><span class="pl-title">{{ t('settings.network') }}</span><span class="pl-desc">{{ t('settings.phoneNetworkDesc') }}</span></span>
          <span class="pl-value">{{ proxyValue }}</span><svg class="pl-chev" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="m9 6 6 6-6 6"/></svg>
        </button>
      </div>
      <div v-if="busy && busyScope === 'local'" class="busy pl-busy" role="status">{{ busy }}</div>

      <div class="pl-label">{{ t('settings.about') }}</div>
      <div class="pl-group">
        <button type="button" class="pl-row" @click="openPhonePage('about')">
          <img class="pl-app-icon" src="/icon-192.png" alt="" />
          <span class="pl-text"><span class="pl-title">{{ t('app.name') }}</span><span class="pl-desc">{{ !isTauri() ? t('settings.webVersion') : isAndroid ? t('settings.androidVersion') : t('settings.desktopVersion') }} · v{{ CURRENT_VERSION }}</span></span>
          <span v-if="updateInfo?.hasUpdate" class="pl-badge">{{ t('update.newVersion') }}</span>
          <span v-else class="pl-value">{{ t('update.check') }}</span><svg class="pl-chev" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="m9 6 6 6-6 6"/></svg>
        </button>
        <button type="button" class="pl-row" @click="$router.push('/manual')">
          <span class="pl-ico tone-success" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 6.5C10.5 5 8 4.5 4 4.5v13c4 0 6.5.5 8 2 1.5-1.5 4-2 8-2v-13c-4 0-6.5.5-8 2zM12 6.5v13"/></svg></span>
          <span class="pl-text"><span class="pl-title">{{ t('manual.title') }}</span></span><svg class="pl-chev" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="m9 6 6 6-6 6"/></svg>
        </button>
        <button type="button" class="pl-row feedback-row" @click="feedbackOpen = true">
          <span class="pl-ico tone-brand" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5.5h16v10H9l-4 3.5v-3.5H4z"/><path d="M8 9.5h8M8 12.5h5"/></svg></span>
          <span class="pl-text"><span class="pl-title">{{ t('feedback.entry') }}</span><span class="pl-desc">{{ t('feedback.entryDesc') }}</span></span><svg class="pl-chev" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="m9 6 6 6-6 6"/></svg>
        </button>
      </div>
      <div class="pl-end" />
      <FeedbackDialog v-if="feedbackOpen" @close="feedbackOpen = false" />
    </div>

    <!-- 备份与同步 -->
    <section v-show="showSection('sync')" id="settings-sync" class="card section sync-section" aria-labelledby="settings-sync-heading">
      <h2 id="settings-sync-heading" tabindex="-1">{{ t('settings.dataManagement') }}</h2>
      <div class="data-tabs" role="tablist" :aria-label="t('settings.dataManagement')">
        <button v-for="tab in dataTabs" :key="tab.id" :id="'data-tab-' + tab.id" type="button" role="tab" :aria-selected="dataTab === tab.id" :aria-controls="tab.panel" :tabindex="dataTab === tab.id ? 0 : -1" @click="selectDataTab(tab.id)" @keydown="onDataTabKey($event, tab.id)">{{ tab.label }}</button>
      </div>
      <div v-show="dataTab === 'sync'" id="data-panel-sync" role="tabpanel" aria-labelledby="data-tab-sync">


      <!-- 已连接 WebDAV 时显示同步状态 -->
      <div v-if="syncReady" class="sync-bar">
        <div class="sync-bar-main">
          <span class="sync-bar-icon" :class="{ error: syncStatus.error }" aria-hidden="true">
            <svg v-if="syncStatus.error" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 8v5m0 3.5h.01M10.3 3.9 2.6 17.5A2 2 0 0 0 4.3 20.5h15.4a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" /></svg>
            <svg v-else viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 18a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 8.5a4.75 4.75 0 0 1-.25 9.5H7z" /><path d="m9.5 13.5 2 2 3.5-4" /></svg>
          </span>
          <div class="sync-bar-text">
            <div class="row-title">{{ t('sync.targets', { targets: syncTargetNames }) }}</div>
            <span class="sync-status" :class="{ error: syncStatus.error }" role="status" aria-live="polite">{{ syncStatus.text }}</span>
          </div>
          <button class="btn btn-primary sync-now" :disabled="syncState.running || !!busy || !!davStage" @click="doSyncNow">
            <svg :class="{ spinning: syncState.running }" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 0 1-15.5 6.2M3 12a9 9 0 0 1 15.5-6.2" /><path d="M18.5 2.5v3.7h-3.7M5.5 21.5v-3.7h3.7" /></svg>
            {{ syncState.running ? t('sync.running') : t('sync.now') }}
          </button>
        </div>
        <div class="sync-toggles">
          <label for="pc-toggle-1" class="toggle-row">
            <span class="toggle-text">
              <span class="row-title">{{ t('sync.auto') }} <SettingsHelp :text="t('sync.autoHint')" :label="t('sync.auto')" /></span>
            </span>
            <span class="switch">
              <input id="pc-toggle-1" v-model="settings.webdavSyncAuto" type="checkbox" role="switch" :aria-checked="settings.webdavSyncAuto" />
              <span class="switch-track" aria-hidden="true"></span>
            </span>
          </label>
          <label for="pc-toggle-2" class="toggle-row">
            <span class="toggle-text">
              <span class="row-title">{{ t('sync.settings') }} <SettingsHelp :text="t('sync.settingsHint')" :label="t('sync.settings')" /></span>
            </span>
            <span class="switch">
              <input id="pc-toggle-2" v-model="settings.syncSettings" type="checkbox" role="switch" :aria-checked="settings.syncSettings" />
              <span class="switch-track" aria-hidden="true"></span>
            </span>
          </label>
          <label v-if="settings.syncSettings" class="toggle-row toggle-sub">
            <span class="toggle-text">
              <span class="row-title">
                {{ t('sync.secrets') }}
                <svg class="lock" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg>
              </span>
              <span class="row-desc">{{ t('sync.secretsHint') }}</span>
            </span>
            <span class="switch">
              <input type="checkbox" role="switch" :checked="settings.syncSecrets" :aria-checked="settings.syncSecrets" @change="onSecretsToggle" />
              <span class="switch-track" aria-hidden="true"></span>
            </span>
          </label>
        </div>
        <!-- 互传入口 (手机底部标签栏没有「互传」); 「功能」里关闭互传时隐藏 -->
        <router-link v-if="settings.features.transfer" to="/transfer" class="transfer-entry">
          <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M16.3 3.3a1 1 0 0 1 1.4 0l3 3a1 1 0 0 1 0 1.4l-3 3a1 1 0 1 1-1.4-1.4L17.58 8H5a1 1 0 0 1 0-2h12.59l-1.3-1.3a1 1 0 0 1 0-1.4zM7.7 13.3a1 1 0 0 1 0 1.4L6.42 16H19a1 1 0 1 1 0 2H6.41l1.3 1.3a1 1 0 1 1-1.42 1.4l-3-3a1 1 0 0 1 0-1.4l3-3a1 1 0 0 1 1.42 0z" /></svg>
          <span class="toggle-text">
            <span class="row-title">{{ t('transfer.settingsEntry') }} <SettingsHelp :text="t('transfer.settingsEntryDesc')" :label="t('transfer.settingsEntry')" /></span>
          </span>
          <svg class="transfer-entry-chevron" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
        </router-link>
      </div>


      <button class="btn" type="button" :disabled="!!busy||syncState.running" @click="connectionsOpen=true">{{ t('drive.manage') }}</button>
      <DriveConnectionsDialog desktop v-if="connectionsOpen" :select-on-save="false" @close="connectionsOpen=false" />
      <!-- WebDAV 网盘 -->
      <div class="sync-block webdav-block">
        <template v-if="!davShowForm">
          <div class="conn-card">
            <span class="conn-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path :d="DAV_PROVIDER_ICONS[davProviderId]" /></svg>
            </span>
            <div class="conn-id">
              <div class="row-title">
                {{ t(`webdav.provider.${davProviderId}`) }}
                <span class="conn-chip">{{ t('webdav.connected') }}</span>
              </div>
              <div class="conn-sub">
                {{ settings.webdavUser }}<template v-if="!davProvider.url"> · {{ displayHost(settings.webdavUrl) }}</template>
              </div>
            </div>
            <div class="conn-actions">
              <button class="btn btn-sm" :disabled="!!busy" @click="startDavEdit">{{ t('webdav.edit') }}</button>
              <button class="btn btn-sm" :disabled="!!busy" @click="openDavDisconnect">{{ t('webdav.disconnect') }}</button>
            </div>
          </div>
          <label for="pc-toggle-3" class="toggle-row sync-files">
            <span class="toggle-text">
              <span class="row-title">{{ t('sync.files') }} <SettingsHelp :text="t('sync.filesHint')" :label="t('sync.files')" /></span>
            </span>
            <span class="switch">
              <input id="pc-toggle-3" v-model="settings.webdavSyncFiles" type="checkbox" role="switch" :aria-checked="settings.webdavSyncFiles" />
              <span class="switch-track" aria-hidden="true"></span>
            </span>
          </label>
          <div v-if="settings.webdavSyncFiles" class="row sync-download">
            <div class="row-text">
              <div class="row-title">{{ t('sync.downloadMode') }}</div>
              <div v-if="settings.webdavFileDownload === 'onOpen'" class="row-desc">{{ t('sync.downloadModeHint') }}</div>
            </div>
            <div class="segmented" role="group" :aria-label="t('sync.downloadMode')">
              <button :aria-pressed="settings.webdavFileDownload === 'onOpen'" :class="{ active: settings.webdavFileDownload === 'onOpen' }" @click="settings.webdavFileDownload = 'onOpen'">{{ t('sync.downloadOnOpen') }}</button>
              <button :aria-pressed="settings.webdavFileDownload === 'all'" :class="{ active: settings.webdavFileDownload === 'all' }" @click="settings.webdavFileDownload = 'all'">{{ t('sync.downloadAll') }}</button>
            </div>
          </div>
          <details class="more">
            <summary>
              <svg class="more-chevron" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
              {{ t('webdav.more') }}
            </summary>
            <div class="more-body">
              <div class="action-row">
                <button class="btn btn-sm" :disabled="!!busy || syncState.running" @click="davTest">{{ t('settings.testConnection') }}</button>
              </div>
              <div v-if="busy && busyScope === 'dav'" class="busy" role="status">{{ busy }}</div>
              <div v-else-if="davInfo" class="dav-info" :class="{ error: davInfo.error }" role="status">{{ davInfo.text }}</div>
            </div>
          </details>
        </template>

        <template v-else>
          <div class="block-head">
            <div class="row-title">{{ t('webdav.title') }}</div>
            <div class="row-desc">{{ t(syncReady && !davConnected ? 'webdav.descAlt' : 'webdav.desc') }}</div>
          </div>
          <div v-if="davNeedsPass && !davEditing" class="dav-notice" role="status">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg>
            <span>{{ t('webdav.passNeeded') }}</span>
          </div>
          <div class="dav-providers" role="group" :aria-label="t('webdav.chooseProvider')">
            <button
              v-for="p in WEBDAV_PROVIDERS"
              :key="p.id"
              type="button"
              class="dav-provider"
              :class="{ active: davPicked && davDraft.provider === p.id }"
              :aria-pressed="davPicked && davDraft.provider === p.id"
              :disabled="!!davStage"
              @click="pickDavProvider(p.id)"
            >
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="DAV_PROVIDER_ICONS[p.id]" /></svg>
              <span class="dav-provider-text">
                <span class="dav-provider-name">{{ t(`webdav.provider.${p.id}`) }}</span>
                <span class="dav-provider-hint">{{ t(`webdav.providerHint.${p.id}`) }}</span>
              </span>
            </button>
          </div>

          <form v-if="davPicked" class="dav-form" novalidate @submit.prevent="connectWebdav">
            <div v-if="!draftProvider.url" class="field">
              <label class="field-label" for="dav-address">{{ t('webdav.address') }}</label>
              <input
                id="dav-address"
                v-model="davDraft.address"
                class="input"
                type="url"
                inputmode="url"
                autocapitalize="off"
                autocomplete="url"
                spellcheck="false"
                :placeholder="t(`webdav.addressPlaceholder.${davDraft.provider}`)"
                :disabled="!!davStage"
              />
              <div class="field-hint">{{ t(`webdav.addressHint.${davDraft.provider}`) }}</div>
            </div>
            <div class="dav-grid">
              <div class="field">
                <label class="field-label" for="dav-user">{{ t('webdav.user') }}</label>
                <input
                  id="dav-user"
                  v-model="davDraft.user"
                  class="input"
                  autocomplete="username"
                  autocapitalize="off"
                  spellcheck="false"
                  :placeholder="t(`webdav.userPlaceholder.${draftProvider.url ? davDraft.provider : 'default'}`)"
                  :disabled="!!davStage"
                />
              </div>
              <div class="field">
                <label class="field-label" for="dav-pass">{{ draftProvider.appPasswordUrl ? t('webdav.appPassword') : t('webdav.password') }}</label>
                <input
                  id="dav-pass"
                  ref="davPassInput"
                  v-model="davDraft.pass"
                  class="input"
                  type="password"
                  autocomplete="current-password"
                  :placeholder="draftProvider.appPasswordUrl ? t('webdav.appPasswordPlaceholder') : t('webdav.passwordPlaceholder')"
                  :aria-invalid="davErrorKind === 'auth'"
                  :aria-describedby="davError ? 'dav-error' : undefined"
                  :disabled="!!davStage"
                />
              </div>
            </div>
            <div v-if="draftProvider.appPasswordUrl" class="field-hint dav-app-pass">
              {{ t(`webdav.appPasswordHint.${davDraft.provider}`) }}
              <button type="button" class="link-btn" @click="openExternalUrl(draftProvider.appPasswordUrl!)">
                {{ t(`webdav.getAppPassword.${davDraft.provider}`) }}
                <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4" /></svg>
              </button>
            </div>
            <div v-if="davWebNote" class="field-hint">{{ davWebNote }}</div>
            <div v-if="davError" id="dav-error" class="dav-error" role="alert">{{ davError }}</div>
            <div class="dav-submit">
              <button type="submit" class="btn btn-primary dav-connect" :disabled="!!davStage">
                <svg v-if="davStage" class="spinning" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-6.2-8.56" /></svg>
                {{ davStage ? t('webdav.connecting') : t('webdav.connect') }}
              </button>
              <button v-if="davEditing" type="button" class="btn" :disabled="!!davStage" @click="cancelDavEdit">{{ t('common.cancel') }}</button>
              <button v-else-if="davNeedsPass" type="button" class="btn" :disabled="!!davStage" @click="openDavDisconnect">{{ t('webdav.disconnect') }}</button>
              <span v-if="davStageText" class="dav-stage" role="status" aria-live="polite">{{ davStageText }}</span>
            </div>
          </form>
        </template>
      </div>
      </div>
      <div v-show="dataTab === 'backup'" id="data-panel-backup" role="tabpanel" aria-labelledby="data-tab-backup">
      <input ref="backupInput" type="file" accept=".okf.zip,.lightread,.zip" hidden @change="doImport" />
      <div v-if="busy && busyScope === 'local'" class="busy">{{ busy }}</div>
      <CloudBackupCard desktop unified-actions :local-busy="!!busy" @export="doExport" @import="pickBackup" />
      <details class="legacy-backup"><summary>{{ t('backup.legacy') }}</summary><p class="row-desc">{{ t('backup.legacyHint') }}</p><button class="btn" :disabled="!!busy||syncState.running||!settings.webdavUrl" @click="davRestore">{{ t('cloudBackup.restoreLegacy') }}</button><div v-if="busy && busyScope === 'dav'" class="busy" role="status">{{ busy }}</div></details>
      </div>
      <div v-show="dataTab === 'storage'" id="settings-data" role="tabpanel" aria-labelledby="data-tab-storage">
      <div class="row">
        <div class="row-text">
          <div class="row-title">{{ t('settings.storageBackend') }}</div>
          <div class="row-desc">{{ storageKind === 'filesystem' ? t('settings.storageDesktop') : t('settings.storageWeb') }}</div>
        </div>
      </div>
      <div v-if="isTauri()" class="row">
        <div class="row-text">
          <div class="row-title">{{ t('settings.storageLocation') }}</div>
          <div class="row-desc">
            {{ t('settings.storageLocationDesc') }}<br />
            {{ t('common.current') }}: <code>{{ settings.libraryRoot || t('settings.defaultAppData') }}</code>
          </div>
        </div>
        <div class="row-actions">
          <button class="btn" :disabled="!!migrating" @click="changeLibraryRoot">{{ t('settings.changeLocation') }}</button>
          <button v-if="settings.libraryRoot" class="btn" :disabled="!!migrating" @click="resetLibraryRoot">{{ t('settings.restoreDefault') }}</button>
        </div>
      </div>
      <div v-if="migrating" class="busy">{{ migrating }}</div>

      </div>
    </section>

    <!-- 通用 -->
    <section v-show="showSection('general')" id="settings-general" class="card section" aria-labelledby="settings-general-heading">
      <h2 id="settings-general-heading" tabindex="-1">{{ t('settings.general') }}</h2>
      <div class="row">
        <div class="row-text">
          <div class="row-title">{{ t('settings.language') }}</div>
        </div>
        <div class="segmented" role="group" :aria-label="t('settings.language')">
          <button :aria-pressed="settings.language === 'zh'" :class="{ active: settings.language === 'zh' }" @click="settings.language = 'zh'">中文</button>
          <button :aria-pressed="settings.language === 'en'" :class="{ active: settings.language === 'en' }" @click="settings.language = 'en'">English</button>
        </div>
      </div>
      <div class="row">
        <div class="row-text">
          <div class="row-title">{{ t('settings.appearance') }} <SettingsHelp :text="t('settings.appearanceDesc')" :label="t('settings.appearance')" /></div>
        </div>
        <div class="appearance-options" role="group" :aria-label="t('settings.appearance')">
          <button
            v-for="opt in APPEARANCE_OPTIONS"
            :key="opt.value"
            :aria-pressed="settings.appearance === opt.value"
            :aria-label="t(opt.labelKey)"
            :class="{ active: settings.appearance === opt.value }"
            @click="settings.appearance = opt.value"
          >
            <span class="appearance-preview" :data-theme="opt.value" aria-hidden="true"><span></span><span></span><span></span></span>
            {{ t(opt.labelKey) }}
          </button>
        </div>
      </div>
    </section>

    <!-- 功能: 可选功能开关 (默认关) -->
    <section v-show="showSection('features')" id="settings-features" class="card section" aria-labelledby="settings-features-heading">
      <h2 id="settings-features-heading" tabindex="-1">{{ t('settings.features') }}</h2>
      <p class="section-desc">{{ t('settings.featuresDesc') }}</p>
      <label for="pc-toggle-4" class="toggle-row">
        <span class="toggle-text">
          <span class="row-title">{{ t('settings.featurePapers') }} <SettingsHelp :text="t('settings.featurePapersDesc')" :label="t('settings.featurePapers')" /></span>
        </span>
        <span class="switch">
          <input id="pc-toggle-4" v-model="settings.features.papers" type="checkbox" role="switch" :aria-label="t('settings.featurePapers')" :aria-checked="settings.features.papers" />
          <span class="switch-track" aria-hidden="true"></span>
        </span>
      </label>
<label for="pc-toggle-5" class="toggle-row">
        <span class="toggle-text">
          <span class="row-title">{{ t('settings.featureBooklists') }} <SettingsHelp :text="t('settings.featureBooklistsDesc')" :label="t('settings.featureBooklists')" /></span>
        </span>
        <span class="switch">
          <input id="pc-toggle-5" v-model="settings.features.recommendedBooklists" type="checkbox" role="switch" :aria-label="t('settings.featureBooklists')" :aria-checked="settings.features.recommendedBooklists" />
          <span class="switch-track" aria-hidden="true"></span>
        </span>
      </label>
      <label for="pc-toggle-6" class="toggle-row">
        <span class="toggle-text">
          <span class="row-title">{{ t('settings.featureTransfer') }} <SettingsHelp :text="t('settings.featureTransferDesc')" :label="t('settings.featureTransfer')" /></span>
        </span>
        <span class="switch">
          <input id="pc-toggle-6" v-model="settings.features.transfer" type="checkbox" role="switch" :aria-label="t('settings.featureTransfer')" :aria-checked="settings.features.transfer" />
          <span class="switch-track" aria-hidden="true"></span>
        </span>
      </label>
    </section>

    <!-- 阅读 -->
    <section v-show="showSection('reading')" id="settings-reading" class="card section" aria-labelledby="settings-reading-heading">
      <h2 id="settings-reading-heading" tabindex="-1">{{ t('settings.reading') }}</h2>
      <div class="row">
        <div class="row-text">
          <div class="row-title">{{ t('settings.pdfRenderer') }} <SettingsHelp :text="t('settings.pdfRendererDesc')" :label="t('settings.pdfRenderer')" /></div>
        </div>
        <div class="segmented" role="group" :aria-label="t('settings.pdfRenderer')">
          <button :aria-pressed="settings.pdf.renderer === 'mupdf'" :class="{ active: settings.pdf.renderer === 'mupdf' }" @click="settings.pdf.renderer = 'mupdf'">MuPDF</button>
          <button :aria-pressed="settings.pdf.renderer === 'pdfium'" :class="{ active: settings.pdf.renderer === 'pdfium' }" @click="settings.pdf.renderer = 'pdfium'">PDFium</button>
        </div>
      </div>
      <div class="row row-inline">
        <div class="row-text">
          <div class="row-title">{{ t('settings.resetTypography') }} <SettingsHelp :text="t('settings.resetTypographyDesc')" :label="t('settings.resetTypography')" /></div>
        </div>
        <button class="btn" @click="resetTypographyConfirmed">{{ t('settings.restoreDefault') }}</button>
      </div>
      <!-- 摸鱼模式 (桌面安装版): services/stealth.ts -->
      <div v-if="stealthAvailable" class="stealth-settings">
        <div class="stealth-head">
          <div class="row-title">{{ t('stealth.title') }} <SettingsHelp :text="t('stealth.desc')" :label="t('stealth.title')" /></div>
        </div>
        <label for="pc-toggle-7" class="toggle-row">
          <span class="toggle-text">
            <span class="row-title">{{ t('stealth.autoEnter') }} <SettingsHelp :text="t('stealth.autoEnterDesc')" :label="t('stealth.autoEnter')" /></span>
          </span>
          <span class="switch">
            <input id="pc-toggle-7" v-model="settings.stealth.autoEnter" type="checkbox" role="switch" :aria-checked="settings.stealth.autoEnter" />
            <span class="switch-track" aria-hidden="true"></span>
          </span>
        </label>
        <div class="row">
          <div class="row-text">
            <div class="row-title">{{ t('stealth.bgOpacity') }} <SettingsHelp :text="t('stealth.bgOpacityDesc')" :label="t('stealth.bgOpacity')" /></div>
          </div>
          <div class="ss-range">
            <input v-model.number="settings.stealth.bgOpacity" type="range" :min="STEALTH_BG_MIN" max="1" step="0.05" :aria-label="t('stealth.bgOpacity')" />
            <span class="ss-value">{{ Math.round(settings.stealth.bgOpacity * 100) }}%</span>
          </div>
        </div>
        <div class="row">
          <div class="row-text">
            <div class="row-title">{{ t('stealth.textOpacity') }} <SettingsHelp :text="t('stealth.textOpacityDesc')" :label="t('stealth.textOpacity')" /></div>
          </div>
          <div class="ss-range">
            <input v-model.number="settings.stealth.textOpacity" type="range" :min="STEALTH_TEXT_MIN" max="1" step="0.05" :aria-label="t('stealth.textOpacity')" />
            <span class="ss-value">{{ Math.round(settings.stealth.textOpacity * 100) }}%</span>
          </div>
        </div>
        <div class="row">
          <div class="row-text">
            <div class="row-title">{{ t('stealth.bgColor') }} <SettingsHelp :text="t('stealth.bgColorDesc')" :label="t('stealth.bgColor')" /></div>
          </div>
          <StealthColorPick v-model="settings.stealth.bgColor" :fallback="stealthThemeColors.bg" :label="t('stealth.bgColor')" />
        </div>
        <div class="row">
          <div class="row-text">
            <div class="row-title">{{ t('stealth.textColor') }} <SettingsHelp :text="t('stealth.textColorDesc')" :label="t('stealth.textColor')" /></div>
          </div>
          <StealthColorPick v-model="settings.stealth.textColor" :fallback="stealthThemeColors.fg" :label="t('stealth.textColor')" />
        </div>
        <div class="row">
          <div class="row-text">
            <div class="row-title">{{ t('stealth.font') }} <SettingsHelp :text="t('stealth.fontDesc')" :label="t('stealth.font')" /></div>
          </div>
          <AppSelect v-model="settings.stealth.fontFamily" class="input ss-font" :aria-label="t('stealth.font')" @pointerenter="loadStealthFonts" @focusin="loadStealthFonts">
            <option value="">{{ t('stealth.fontFollow') }}</option>
            <option v-for="f in FONT_FAMILIES.filter(f => f.value)" :key="f.labelKey" :value="f.value">{{ t(f.labelKey) }}</option>
            <optgroup v-if="settings.customFonts.length" :label="t('reader.customFonts')">
              <option v-for="f in settings.customFonts" :key="f.file" :value="`custom:${f.name}`">{{ f.name }}</option>
            </optgroup>
            <optgroup v-if="stealthSystemFonts.length" :label="t('reader.systemFonts')">
              <option v-for="name in stealthSystemFonts" :key="name" :value="`&quot;${name}&quot;`">{{ name }}</option>
            </optgroup>
          </AppSelect>
        </div>
        <div class="row">
          <div class="row-text">
            <div class="row-title">{{ t('stealth.bossKey') }} <SettingsHelp :text="t('stealth.bossKeyDesc')" :label="t('stealth.bossKey')" /></div>
          </div>
          <div class="ss-key">
            <button
              type="button"
              class="btn"
              :class="{ recording }"
              :aria-pressed="recording"
              @click="recording ? stopRecording() : startRecording()"
            >{{ recording ? t('stealth.bossKeyRecording') : (settings.stealth.bossKey ? bossKeyLabel(settings.stealth.bossKey) : t('stealth.bossKeyOff')) }}</button>
            <button v-if="settings.stealth.bossKey && !recording" type="button" class="btn" @click="settings.stealth.bossKey = ''">{{ t('stealth.bossKeyClear') }}</button>
          </div>
        </div>
        <label for="pc-toggle-8" class="toggle-row">
          <span class="toggle-text">
            <span class="row-title">{{ t('stealth.disguise') }} <SettingsHelp :text="t('stealth.disguiseDesc')" :label="t('stealth.disguise')" /></span>
          </span>
          <span class="switch">
            <input id="pc-toggle-8" v-model="settings.stealth.disguise" type="checkbox" role="switch" :aria-checked="settings.stealth.disguise" />
            <span class="switch-track" aria-hidden="true"></span>
          </span>
        </label>
        <div v-if="settings.stealth.disguise" class="row">
          <div class="row-text">
            <div class="row-title">{{ t('stealth.disguiseTitle') }}</div>
          </div>
          <input
            v-model="settings.stealth.disguiseTitle"
            class="input ss-title"
            maxlength="80"
            :placeholder="t('stealth.defaultTitle')"
            :aria-label="t('stealth.disguiseTitle')"
          />
        </div>
        <label for="pc-toggle-9" class="toggle-row">
          <span class="toggle-text">
            <span class="row-title">{{ t('stealth.alwaysOnTop') }} <SettingsHelp :text="t('stealth.alwaysOnTopDesc')" :label="t('stealth.alwaysOnTop')" /></span>
          </span>
          <span class="switch">
            <input id="pc-toggle-9" v-model="settings.stealth.alwaysOnTop" type="checkbox" role="switch" :aria-checked="settings.stealth.alwaysOnTop" />
            <span class="switch-track" aria-hidden="true"></span>
          </span>
        </label>
        <label for="pc-toggle-10" class="toggle-row">
          <span class="toggle-text">
            <span class="row-title">{{ t('stealth.skipTaskbar') }} <SettingsHelp :text="t('stealth.skipTaskbarDesc')" :label="t('stealth.skipTaskbar')" /></span>
          </span>
          <span class="switch">
            <input id="pc-toggle-10" v-model="settings.stealth.skipTaskbar" type="checkbox" role="switch" :aria-checked="settings.stealth.skipTaskbar" />
            <span class="switch-track" aria-hidden="true"></span>
          </span>
        </label>
        <label for="pc-toggle-11" class="toggle-row">
          <span class="toggle-text">
            <span class="row-title">{{ t('stealth.hideFromCapture') }} <SettingsHelp :text="t('stealth.hideFromCaptureDesc')" :label="t('stealth.hideFromCapture')" /></span>
          </span>
          <span class="switch">
            <input id="pc-toggle-11" v-model="settings.stealth.hideFromCapture" type="checkbox" role="switch" :aria-checked="settings.stealth.hideFromCapture" />
            <span class="switch-track" aria-hidden="true"></span>
          </span>
        </label>
      </div>
    </section>

    <!-- AI 助手 -->
    <section v-show="showSection('ai')" id="settings-ai" class="card section" aria-labelledby="settings-ai-heading">
      <h2 id="settings-ai-heading" tabindex="-1">{{ t('settings.aiTitle') }}</h2>
      <p class="section-desc">{{ t('settings.aiDesc') }}</p>
      <div class="field-grid ai-fields">
        <div class="field field-wide">
          <label class="field-label" for="ai-provider">{{ t('settings.aiProvider') }}</label>
          <AiProviderPicker v-model="settings.aiProvider" @change="onAiProviderChange" />
          <p class="ai-provider-hint">{{ t(`aiProvider.${aiPreset.id}Desc`) }}</p>
        </div>
        <div v-if="aiLocal" class="field field-wide">
          <LocalChatModels />
        </div>
        <div v-else class="field">
          <label class="field-label" for="ai-model">{{ t('settings.aiModelLabel') }}</label>
          <input id="ai-model" v-model="settings.aiModel" class="input" autocapitalize="off" spellcheck="false" :placeholder="t('settings.aiModelPh')" />
        </div>
        <div v-if="aiShowBaseUrl && !aiLocal" class="field field-wide">
          <label class="field-label" for="ai-base-url">{{ t('settings.aiBaseUrlLabel') }}</label>
          <input id="ai-base-url" v-model="settings.aiBaseUrl" class="input" type="url" inputmode="url" autocapitalize="off" spellcheck="false" placeholder="https://api.siliconflow.cn/v1" />
        </div>
        <div v-if="aiNeedsKey && !aiLocal" class="field field-wide">
          <label class="field-label" for="ai-key">API Key</label>
          <input id="ai-key" v-model="settings.aiApiKey" class="input" type="password" :placeholder="t('settings.aiKeyPh')" autocomplete="new-password" />
        </div>
      </div>
      <div class="ai-actions">
        <button class="btn btn-primary" :disabled="aiTesting || (aiLocal ? !aiConfigured() : !settings.aiBaseUrl.trim() || !settings.aiModel.trim() || (aiPreset.needsKey && !settings.aiApiKey.trim()))" @click="testAi">
          {{ aiTesting ? t('settings.testing') : t('settings.aiTest') }}
        </button>
        <button v-if="!aiShowBaseUrl && !aiLocal" type="button" class="link-btn" @click="aiBaseUrlOpen = true">{{ t('settings.aiEditBaseUrl') }}</button>
        <button v-if="aiDocsUrl" type="button" class="link-btn" @click="download(aiDocsUrl)">{{ t('settings.aiGetKey') }}</button>
      </div>
      <div v-if="aiTestResult" class="dav-info ai-result" role="status">{{ aiTestResult }}</div>
      <LocalModelPack />
      <LocalModelPack kind="tts" />
    </section>

    <section
      v-if="settings.features.papers && paperAgentRuntimeAvailable()"
      v-show="showSection('agents')"
      id="settings-agents"
      class="card section agents-section"
      :class="{ open: agentsOpen }"
      aria-labelledby="settings-agents-heading"
    >
      <!-- 默认收起: 标题行即开关, 收起时右侧显示当前引擎与状态; 被程序聚焦 (分区导航 / 深链) 时自动展开 -->
      <h2 id="settings-agents-heading" class="agents-heading" tabindex="-1" @focus="setAgentsOpen(true)">
        <button
          type="button"
          class="agents-toggle"
          :aria-expanded="agentsOpen"
          aria-controls="settings-agents-body"
          @click="setAgentsOpen(!agentsOpen)"
        >
          <span class="agents-toggle-title">{{ t('settings.paperAgentsTitle') }}</span>
          <span
            class="agents-summary"
            :class="`is-${agentsSummary.state}`"
            :title="agentsSummary.reason || undefined"
          >
            <span class="agent-dot" aria-hidden="true" />
            <span class="agents-summary-engine">{{ agentsSummary.label }}</span>
            <span class="agents-summary-sep" aria-hidden="true">·</span>
            <span>{{ agentsSummary.text }}</span>
          </span>
          <svg class="agents-chevron" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
        </button>
      </h2>
      <div id="settings-agents-body" class="agents-body">
        <div class="agents-body-inner">
          <div class="row row-inline agents-intro">
            <div class="row-text">
              <div class="row-title">{{ t('settings.paperAgentsEngine') }} <SettingsHelp :text="t('settings.paperAgentsDesc')" :label="t('settings.paperAgentsEngine')" /></div>
            </div>
            <button type="button" class="btn btn-sm" :disabled="checkingPaperAgents" @click="refreshPaperAgentStatuses">
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" :class="{ spinning: checkingPaperAgents }"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" /></svg>
              {{ checkingPaperAgents ? t('settings.testing') : t('settings.paperAgentsCheck') }}
            </button>
          </div>

          <div class="agent-engines" role="radiogroup" :aria-label="t('settings.paperAgentsDefault')">
            <div
              v-for="engine in paperAgentEngines"
              :key="engine.id"
              class="agent-engine"
              :class="{ selected: settings.paperAgentEngine === engine.id }"
            >
              <label class="agent-engine-head">
                <input
                  v-model="settings.paperAgentEngine"
                  class="agent-radio"
                  type="radio"
                  name="paper-agent-engine"
                  :value="engine.id"
                />
                <span class="agent-engine-name">{{ engine.label }}</span>
                <span v-if="settings.paperAgentEngine === engine.id" class="agent-current">{{ t('settings.paperAgentsCurrent') }}</span>
                <span class="agent-status" :class="`is-${paperAgentState(engine.id)}`">
                  <span class="agent-dot" aria-hidden="true" />
                  {{ t(AGENT_STATE_KEYS[paperAgentState(engine.id)]) }}
                </span>
              </label>
              <div class="agent-path-row">
                <input
                  v-model="settings.paperAgentExecutables[engine.id]"
                  class="input"
                  spellcheck="false"
                  autocapitalize="off"
                  :placeholder="t('settings.paperAgentsPathPlaceholder')"
                  :aria-label="`${engine.label} · ${t('settings.paperAgentsPathPlaceholder')}`"
                  @change="refreshPaperAgentStatuses"
                />
                <button type="button" class="btn btn-sm" @click="choosePaperAgentExecutable(engine.id)">
                  {{ t('settings.paperAgentsBrowse') }}
                </button>
              </div>
              <div
                v-if="paperAgentStatuses[engine.id]?.path || paperAgentState(engine.id) === 'unavailable'"
                class="agent-engine-meta"
              >
                <template v-if="paperAgentStatuses[engine.id]?.path">
                  <span v-if="paperAgentStatuses[engine.id]?.version" class="agent-version">{{ paperAgentStatuses[engine.id]?.version }}</span>
                  <code>{{ paperAgentStatuses[engine.id]?.path }}</code>
                </template>
                <span v-if="paperAgentState(engine.id) === 'unavailable' && paperAgentReason(engine.id)" class="agent-reason">
                  {{ paperAgentReason(engine.id) }}
                </span>
              </div>
            </div>
          </div>

          <p class="agent-settings-note">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></svg>
            <span>{{ t('settings.paperAgentsNote') }}</span>
          </p>
        </div>
      </div>
    </section>

    <!-- 网络 -->
    <section v-show="showSection('network')" id="settings-network" class="card section" aria-labelledby="settings-network-heading">
      <h2 id="settings-network-heading" tabindex="-1">{{ t('settings.network') }}</h2>
      <template v-if="isTauri()">
        <div class="row">
          <div class="row-text">
            <div class="row-title">{{ t('settings.proxyTitle') }}</div>
            <div class="row-desc">
              {{ t('settings.proxyDesc') }}
              ({{ t('settings.proxyDescPort') }} <code>7890</code>)
            </div>
          </div>
        </div>
        <div class="proxy-grid">
          <AppSelect v-model="proxy.scheme" class="input" :aria-label="t('settings.proxyTitle')">
            <option v-for="s in PROXY_SCHEMES" :key="s.value" :value="s.value">{{ s.labelKey ? t(s.labelKey) : s.label }}</option>
          </AppSelect>
          <input v-model="proxy.host" class="input" :placeholder="t('settings.proxyHostPlaceholder')" :aria-label="t('settings.proxyHostPlaceholder')" :disabled="!proxy.scheme" />
          <input v-model="proxy.port" class="input port" inputmode="numeric" :placeholder="t('settings.proxyPort')" :aria-label="t('settings.proxyPort')" :disabled="!proxy.scheme" />
        </div>
        <div v-if="proxy.scheme" class="proxy-grid">
          <input v-model="proxy.username" class="input" :placeholder="t('common.usernameOptional')" :aria-label="t('common.usernameOptional')" autocomplete="off" />
          <input v-model="proxy.password" class="input" type="password" :placeholder="t('common.passwordOptional')" :aria-label="t('common.passwordOptional')" autocomplete="new-password" />
          <button class="btn port" :disabled="testing" @click="testProxy">
            {{ testing ? t('settings.testingProxy') : t('settings.testConnection') }}
          </button>
        </div>
        <div v-if="settings.httpProxy" class="proxy-current">{{ t('common.current') }}: <code>{{ settings.httpProxy }}</code></div>
        <div v-if="testResult" class="proxy-result">{{ testResult }}</div>
      </template>
      <template v-else>
        <div class="field">
          <label class="row-title" for="cors-proxy">{{ t('settings.corsTitle') }}</label>
          <div class="row-desc cors-desc">
            {{ t('settings.corsDesc1') }}
            {{ t('settings.corsDesc2pre') }} <code>{url}</code> {{ t('settings.corsDesc2post') }}
          </div>
          <input
            id="cors-proxy"
            v-model="settings.corsProxy"
            class="input proxy-input"
            type="url"
            inputmode="url"
            autocapitalize="off"
            spellcheck="false"
            placeholder="https://your-proxy.example.com/?url={url}"
          />
        </div>
      </template>
    </section>

    <!-- 关于 -->
    <section v-show="showSection('about')" id="settings-about" class="card section" aria-labelledby="settings-about-heading">
      <h2 id="settings-about-heading" tabindex="-1">{{ t('settings.about') }}</h2>

      <div class="app-identity">
        <img class="app-icon" src="/icon-192.png" :alt="t('app.name')" />
        <div class="app-meta">
          <div class="app-name">
            {{ t('app.name') }}
            <span class="version-chip">v{{ CURRENT_VERSION }}</span>
            <span class="env-chip">{{ !isTauri() ? t('settings.webVersion') : isAndroid ? t('settings.androidVersion') : t('settings.desktopVersion') }}</span>
          </div>
          <div class="app-tagline">{{ t('settings.tagline') }}</div>
        </div>
        <div class="about-actions">
          <button class="btn" @click="$router.push('/manual')">{{ t('manual.title') }}</button>
          <button class="btn" :disabled="checking" @click="doCheckUpdate()">
            {{ checking ? t('update.checking') : t('update.check') }}
          </button>
        </div>
      </div>

      <!-- 检查结果 -->
      <div v-if="checkError" class="update-state error" role="alert">
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20zm0 2a8 8 0 1 0 0 16 8 8 0 0 0 0-16zm0 3a1 1 0 0 1 1 1v5a1 1 0 1 1-2 0V8a1 1 0 0 1 1-1zm0 8.5a1.25 1.25 0 1 1 0 2.5 1.25 1.25 0 0 1 0-2.5z"/></svg>
        {{ checkError }}
      </div>
      <div v-else-if="checkedManually && !checking && updateInfo && !updateInfo.hasUpdate" class="update-state ok" role="status">
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20zm0 2a8 8 0 1 0 0 16 8 8 0 0 0 0-16zm4.2 5.3a1 1 0 0 1 0 1.4l-4.9 4.9a1 1 0 0 1-1.4 0l-2.1-2.1a1 1 0 1 1 1.4-1.4l1.4 1.4 4.2-4.2a1 1 0 0 1 1.4 0z"/></svg>
        {{ t('update.latest') }}
      </div>

      <!-- 新版本卡片 -->
      <div v-if="updateInfo?.hasUpdate" class="update-card">
        <div class="update-head">
          <span class="update-badge">{{ t('update.newVersion') }}</span>
          <strong>v{{ updateInfo.version }}</strong>
          <span class="update-date">{{ updateInfo.publishedAt }}</span>
        </div>
        <pre v-if="updateInfo.notes" class="update-notes">{{ updateInfo.notes }}</pre>
        <div class="update-actions">
          <template v-for="(d, i) in downloads.filter(x => x.recommended)" :key="d.url">
            <button
              class="btn btn-sm"
              :class="{ 'btn-primary': i === 0 }"
              :disabled="!!installing"
              @click="downloadOption(d)"
            >
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v11m0 0 4-4m-4 4-4-4M5 17v2a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-2"/></svg>
              {{ d.label }} · {{ fmtSize(d.size) }}
            </button>
            <button class="copy-link-btn" :title="t('update.copyLinkTitle')" :aria-label="t('update.copyLinkTitle')" @click="doCopyLink(d.url)">
              <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M8 5a3 3 0 0 1 3-3h8a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3h-2v-2h2a1 1 0 0 0 1-1V5a1 1 0 0 0-1-1h-8a1 1 0 0 0-1 1v2H8V5zM2 11a3 3 0 0 1 3-3h8a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3v-8zm3-1a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1H5z"/></svg>
            </button>
          </template>
          <a class="all-downloads" href="javascript:void 0" @click="download(updateInfo.pageUrl)">
            {{ t('update.allPlatforms') }}
          </a>
        </div>
        <div v-if="installing" class="install-progress">
          {{ installing }}
          <span v-if="settings.httpProxy" class="install-hint">{{ t('update.viaProxy', { proxy: settings.httpProxy }) }}</span>
        </div>
        <div v-else-if="installedPath && isAndroidApp" class="install-done" role="status">
          <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20zm0 2a8 8 0 1 0 0 16 8 8 0 0 0 0-16zm4.2 5.3a1 1 0 0 1 0 1.4l-4.9 4.9a1 1 0 0 1-1.4 0l-2.1-2.1a1 1 0 1 1 1.4-1.4l1.4 1.4 4.2-4.2a1 1 0 0 1 1.4 0z"/></svg>
          <template v-if="needsInstallPermission">
            {{ t('update.needInstallPermission') }}
            <button class="btn btn-sm btn-primary" @click="openInstallPermission()">{{ t('update.allowInstall') }}</button>
          </template>
          <template v-else>
            {{ t('update.readyToInstall') }}
            <button class="btn btn-sm" @click="installDownloaded()">{{ t('update.install') }}</button>
          </template>
        </div>
        <div v-else-if="installedPath" class="install-done">
          <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20zm0 2a8 8 0 1 0 0 16 8 8 0 0 0 0-16zm4.2 5.3a1 1 0 0 1 0 1.4l-4.9 4.9a1 1 0 0 1-1.4 0l-2.1-2.1a1 1 0 1 1 1.4-1.4l1.4 1.4 4.2-4.2a1 1 0 0 1 1.4 0z"/></svg>
          {{ t('update.downloadedTo') }} <code>{{ installedPath }}</code>
          <button class="btn btn-sm" @click="installDownloaded()">{{ t('update.openInstaller') }}</button>
        </div>
        <p v-else-if="canInAppInstall() && isAndroidApp" class="install-tip">{{ t('update.installTipAndroid') }}</p>
        <p v-else-if="canInAppInstall()" class="install-tip">
          {{ t('update.installTipMain') }}{{ settings.httpProxy ? t('update.installTipProxied') : t('update.installTipNoProxy') }}{{ t('update.installTipEnd') }}
        </p>
      </div>

      <AboutLinks v-if="showSection('about')" />

      <div class="star-callout">
        <div class="star-mark" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M12 2.5a1 1 0 0 1 .9.56l2.44 4.95 5.46.8a1 1 0 0 1 .56 1.7l-3.95 3.85.93 5.44a1 1 0 0 1-1.45 1.05L12 18.28l-4.89 2.57a1 1 0 0 1-1.45-1.05l.93-5.44-3.95-3.85a1 1 0 0 1 .56-1.7l5.46-.8 2.44-4.95A1 1 0 0 1 12 2.5z"/></svg>
        </div>
        <div class="star-copy">
          <div class="star-title">{{ t('settings.starTitle') }}</div>
          <div class="star-desc">{{ t('settings.starDesc') }}</div>
        </div>
        <button class="btn btn-primary star-action" @click="download(REPO_URL)">
          {{ t('settings.starAction') }}
        </button>
      </div>

      <div class="about">
        <details class="about-formats">
          <summary>{{ t('settings.aboutFormatsShort') }}</summary>
          <p>{{ t('settings.aboutFormats') }}</p>
        </details>
        <p class="about-links">
          <a href="javascript:void 0" @click="download(REPO_URL)">{{ t('settings.repoLink') }}</a>
          <a href="javascript:void 0" @click="download(ISSUES_URL)">{{ t('settings.issuesLink') }}</a>
          <a href="javascript:void 0" @click="download(RELEASES_URL)">{{ t('settings.releasesLink') }}</a>
        </p>
        <p class="muted">
          {{ t('settings.maintainer') }}: Bexori · {{ t('settings.license') }}: GNU AGPL v3.0+
        </p>
        <p class="muted">{{ t('settings.upstream') }}: <a href="javascript:void 0" @click="download('https://github.com/yzfly/LightRead')">LightRead · 江树 / 云中江树</a></p>
        <p class="muted">{{ t('settings.manualOrigin') }}</p>
        <p class="muted">{{ t('settings.privacySummary') }} <a href="javascript:void 0" @click="download(SITE_PRIVACY_URL)">{{ t('settings.privacy') }}</a>
        </p>
      </div>
    </section>

    <!-- 手机设置: 选择面板 -->
    <AppModal v-if="phoneSheet === 'appearance'" :title="t('settings.appearance')" :description="t('settings.appearanceDesc')" @close="phoneSheet = ''">
      <div class="ps-list" role="radiogroup" :aria-label="t('settings.appearance')">
        <button
          v-for="opt in APPEARANCE_OPTIONS"
          :key="opt.value"
          type="button"
          role="radio"
          class="ps-row"
          :class="{ on: settings.appearance === opt.value }"
          :aria-checked="settings.appearance === opt.value"
          @click="pickSheet(() => (settings.appearance = opt.value))"
        >
          <span class="ps-ico" aria-hidden="true"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path :d="opt.icon" /></svg></span>
          <span class="ps-label">{{ t(opt.labelKey) }}</span><svg class="ps-tick" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" d="m5 12.5 4.5 4.5L19 7.5"/></svg>
        </button>
      </div>
    </AppModal>
    <AppModal v-if="phoneSheet === 'language'" :title="t('settings.language')" @close="phoneSheet = ''">
      <div class="ps-list" role="radiogroup" :aria-label="t('settings.language')">
        <button
          v-for="opt in [{ value: 'zh', label: '中文' }, { value: 'en', label: 'English' }] as const"
          :key="opt.value"
          type="button"
          role="radio"
          class="ps-row"
          :class="{ on: settings.language === opt.value }"
          :aria-checked="settings.language === opt.value"
          @click="pickSheet(() => (settings.language = opt.value))"
        ><span class="ps-label">{{ opt.label }}</span><svg class="ps-tick" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" d="m5 12.5 4.5 4.5L19 7.5"/></svg></button>
      </div>
    </AppModal>
    <AppModal v-if="phoneSheet === 'pdf'" :title="t('settings.pdfRenderer')" :description="t('settings.pdfRendererDesc')" @close="phoneSheet = ''">
      <div class="ps-list" role="radiogroup" :aria-label="t('settings.pdfRenderer')">
        <button
          v-for="opt in (['mupdf', 'pdfium'] as const)"
          :key="opt"
          type="button"
          role="radio"
          class="ps-row"
          :class="{ on: settings.pdf.renderer === opt }"
          :aria-checked="settings.pdf.renderer === opt"
          @click="pickSheet(() => (settings.pdf.renderer = opt))"
        ><span class="ps-label">{{ opt === 'mupdf' ? 'MuPDF' : 'PDFium' }}</span><svg class="ps-tick" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" d="m5 12.5 4.5 4.5L19 7.5"/></svg></button>
      </div>
    </AppModal>
    <AppModal v-if="phoneSheet === 'goal'" :title="t('settings.dailyGoal')" :description="t('stats.goalHint')" @close="phoneSheet = ''">
      <div class="ps-goals" role="radiogroup" :aria-label="t('stats.goalPickerAria')">
        <button
          v-for="m in goalOptions"
          :key="m"
          type="button"
          role="radio"
          :class="{ on: settings.dailyGoalMinutes === m }"
          :aria-checked="settings.dailyGoalMinutes === m"
          @click="pickSheet(() => (settings.dailyGoalMinutes = m))"
        >{{ m === 0 ? t('stats.goalOff') : m }}</button>
      </div>
    </AppModal>
    <MigrationDialog v-if="preparedMigration || migrationResult" :preview="preparedMigration?.preview" :result="migrationResult" @close="closeMigration" @confirm="confirmMigration" />
    <AppModal v-if="phoneSheet === 'backup'" :title="t('settings.backupRestore')" :description="t('settings.backupDesc')" @close="phoneSheet = ''">
      <div class="ps-list">
        <button type="button" class="ps-row" :disabled="!!busy" @click="sheetThen(doExport)">
          <span class="ps-ico brand" aria-hidden="true"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 4v11m-5-5 5 5 5-5M5 20h14"/></svg></span>
          <span class="ps-label">{{ t('settings.exportBackup') }}</span>
        </button>
        <button type="button" class="ps-row" :disabled="!!busy" @click="sheetThen(pickBackup)">
          <span class="ps-ico" aria-hidden="true"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7.5 12 3l9 4.5v9L12 21l-9-4.5zM3 7.5l9 4.5 9-4.5M12 12v9"/></svg></span>
          <span class="ps-label">{{ t('settings.importBackup') }}</span>
        </button>
      </div>
    </AppModal>
    <AppModal v-if="showSecretsConfirm" :title="t('sync.secretsConfirmTitle')" initial-focus=".settings-confirm-cancel" @close="showSecretsConfirm = false">
      <div class="settings-confirm-body"><p>{{ t('sync.secretsConfirmBody') }}</p><p>{{ t('sync.secretsConfirmAdvice') }}</p></div>
      <template #footer><div class="modal-actions">
        <button ref="secretsCancelBtn" class="btn settings-confirm-cancel" @click="showSecretsConfirm = false">{{ t('common.cancel') }}</button>
        <button class="btn btn-primary" @click="confirmSecrets">{{ t('sync.secretsConfirmAction') }}</button>
      </div></template>
    </AppModal>
    <AppModal v-if="showDavDisconnect" :title="t('webdav.disconnectTitle', { name: t(`webdav.provider.${davProviderId}`) })" initial-focus=".settings-confirm-cancel" @close="showDavDisconnect = false">
      <div class="settings-confirm-body"><p>{{ t('webdav.disconnectConfirm') }}</p></div>
      <template #footer><div class="modal-actions">
        <button ref="davDisconnectCancel" class="btn settings-confirm-cancel" @click="showDavDisconnect = false">{{ t('common.cancel') }}</button>
        <button class="btn btn-danger" @click="confirmDavDisconnect">{{ t('webdav.disconnect') }}</button>
      </div></template>
    </AppModal>
  </div>
</template>

<style scoped>
.data-tabs{display:flex;gap:4px;margin:16px 0 20px;padding:4px;background:var(--bg);border:1px solid var(--border);border-radius:var(--radius);width:fit-content;max-width:100%}
.data-tabs button{border:0;background:transparent;color:var(--text-3);padding:9px 16px;border-radius:calc(var(--radius) - 3px);cursor:pointer;font:inherit;font-size:14px;white-space:nowrap}
.data-tabs button[aria-selected="true"]{background:var(--surface);color:var(--brand);box-shadow:0 1px 3px #00000012}
.data-tabs button:focus-visible{outline:2px solid var(--brand);outline-offset:2px}
@media(max-width:420px){.data-tabs{width:100%}.data-tabs button{flex:1;padding:9px 6px}}

.stealth-settings {
  display: flex;
  flex-direction: column;
  margin-top: var(--space-3);
  padding-top: var(--space-3);
  border-top: 1px solid var(--border);
}
.stealth-head {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  margin-bottom: var(--space-2);
}
.ss-range {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex-shrink: 0;
}
.ss-range input {
  width: 160px;
}
.ss-value {
  min-width: 3em;
  color: var(--text-2);
  font-size: var(--fs-small);
  font-variant-numeric: tabular-nums;
  text-align: right;
}
.ss-key {
  display: flex;
  gap: var(--space-2);
  flex-shrink: 0;
}
.ss-key .recording {
  border-color: var(--brand);
  color: var(--brand);
}
.ss-title {
  width: 200px;
  flex-shrink: 0;
}
.ss-font {
  width: 200px;
  flex-shrink: 0;
}
.about-formats summary { min-height: 44px; display: flex; align-items: center; gap: 8px; cursor: pointer; color: var(--text-2); }
.about-formats summary::before { content: '＋'; }
.about-formats[open] summary::before { content: '−'; }
.about-formats p { margin: 0 0 12px; }

.settings-confirm-body { padding: 20px; line-height: 1.7; color: var(--text-2); }
.settings-confirm-body p + p { margin-top: 12px; }
.modal-actions .btn { min-height: 44px; }

.ai-provider-hint { margin: 2px 0 0; color: var(--text-3); font-size: 12px; line-height: 1.5; }
.ai-fields .field:has(#ai-model) { grid-column: 1 / -1; }
.ai-actions .btn, .ai-actions .link-btn { min-height: 44px; }

/* ================= 页面骨架 ================= */
.settings {
  --nav-h: 52px;
  padding: var(--page-top) var(--page-x) calc(var(--page-bottom) + var(--lr-safe-bottom));
  max-width: calc(var(--page-max-narrow) + 2 * var(--page-x));
  margin: 0 auto;
}
h1 {
  font-size: var(--page-title);
  font-weight: 700;
  letter-spacing: -0.01em;
  margin-bottom: 6px;
}

/* Desktop categories share a row with the one visible content panel. */
.settings--desktop {
  display: grid;
  grid-template-columns: 168px minmax(0, 1fr);
  gap: 20px 24px;
  align-items: start;
  width: 100%;
  max-width: calc(1180px + 2 * var(--page-x));
}
.settings--desktop > h1 {
  grid-column: 1 / -1;
  margin: 0;
  padding-right: var(--chrome-inset-right);
}
.settings-nav {
  grid-column: 1;
  grid-row: 2;
  position: sticky;
  top: 20px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 6px;
  min-width: 0;
  max-height: calc(100vh - 104px);
  overflow-y: auto;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--card);
}
.nav-chip {
  width: 100%;
  min-height: 42px;
  padding: 10px 12px;
  border: 0;
  border-radius: var(--radius);
  background: transparent;
  color: var(--text-2);
  font-size: 13px;
  font-weight: 500;
  text-align: left;
  line-height: 1.5;
  cursor: pointer;
  transition: background var(--dur-fast) var(--ease), color var(--dur-fast) var(--ease);
}
.nav-chip:hover {
  color: var(--text);
  background: var(--bg);
}
.nav-chip.active {
  background: var(--brand);
  color: var(--on-brand);
}
.nav-chip:focus-visible {
  outline: none;
  box-shadow: var(--ring);
}
.settings--desktop > .section {
  grid-column: 2;
  grid-row: 2;
  width: 100%;
  min-width: 0;
  margin: 0;
  scroll-margin-top: 20px;
}
@media (min-width: 721px) and (max-width: 1000px) {
  .settings--desktop { grid-template-columns: 140px minmax(0, 1fr); gap: 16px; }
  .settings--desktop > .section { padding-inline: 16px; }
  .nav-chip { padding-inline: 10px; }
}

.section {
  padding: 4px 20px 6px;
  margin-bottom: 14px;
  scroll-margin-top: calc(var(--nav-h) + 8px);
}
h2 {
  font-size: 15px;
  font-weight: 650;
  letter-spacing: -0.005em;
  color: var(--text);
  padding: 16px 0 4px;
}
h2:focus {
  outline: none;
}
.section-desc {
  font-size: 12.5px;
  line-height: 1.65;
  color: var(--text-3);
  margin: 4px 0 2px;
}

/* ================= 行: 标题 + 一行说明, 控件在右 (手机上可换到下方) ================= */
.row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 12px 0;
}
.row + .row,
.row + .busy + .row {
  border-top: 1px solid color-mix(in srgb, var(--border) 70%, transparent);
}
.row-text {
  min-width: 0;
}
.row-title {
  font-size: 14px;
  font-weight: 550;
  color: var(--text);
}
.row-desc {
  font-size: 12.5px;
  color: var(--text-3);
  margin-top: 3px;
  line-height: 1.6;
}
.row-desc code,
.proxy-current code,
.install-done code {
  font-family: var(--font-mono);
  font-size: 0.92em;
  background: var(--surface-2);
  padding: 1px 5px;
  border-radius: 4px;
}
.row > .btn {
  flex-shrink: 0;
}
.row-actions {
  display: flex;
  gap: 8px;
  flex-shrink: 0;
  flex-wrap: wrap;
  justify-content: flex-end;
}
.busy {
  font-size: 12px;
  color: var(--brand);
  padding: 0 0 10px;
}

/* ---- 开关行 ---- */
.toggle-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 12px 0;
  cursor: pointer;
}
.toggle-row + .toggle-row {
  border-top: 1px solid color-mix(in srgb, var(--border) 70%, transparent);
}
.toggle-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.toggle-text .row-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.toggle-sub {
  padding-left: 14px;
  margin-left: 2px;
  border-left: 2px solid var(--border);
}
.toggle-row.toggle-sub {
  border-top: none;
  padding-top: 2px;
  padding-bottom: 2px;
  margin-bottom: 12px;
  min-height: 0;
}
.lock {
  color: var(--warning);
}
.switch {
  position: relative;
  width: 40px;
  height: 24px;
  flex-shrink: 0;
}
.switch input {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  margin: 0;
  opacity: 0;
  cursor: pointer;
  z-index: 1;
}
.switch-track {
  position: absolute;
  inset: 0;
  border-radius: var(--radius-pill);
  background: var(--border-strong);
  transition: background var(--dur) var(--ease);
}
.switch-track::after {
  content: '';
  position: absolute;
  top: 3px;
  left: 3px;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: var(--on-brand);
  box-shadow: var(--shadow-sm);
  transition: transform var(--dur) var(--ease);
}
.switch input:checked + .switch-track {
  background: var(--brand);
}
.switch input:checked + .switch-track::after {
  transform: translateX(16px);
}
.switch input:focus-visible + .switch-track {
  box-shadow: var(--ring);
}
.switch input:disabled + .switch-track {
  opacity: 0.5;
}

/* ---- 表单 ---- */
.field {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
}
.field-label {
  font-size: 12.5px;
  font-weight: 550;
  color: var(--text-2);
}
.field-hint {
  font-size: 12px;
  color: var(--text-3);
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.field-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
  margin-top: 12px;
}
.field-wide {
  grid-column: 1 / -1;
}
.link-btn {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  border: none;
  background: none;
  padding: 0;
  font: inherit;
  font-weight: 550;
  color: var(--brand);
  cursor: pointer;
}
.link-btn:hover {
  text-decoration: underline;
}
.link-btn:focus-visible {
  outline: none;
  box-shadow: var(--ring);
  border-radius: 4px;
}

/* ---- 折叠: 更多操作 / 统计详情 ---- */
.more {
  border-top: 1px solid color-mix(in srgb, var(--border) 70%, transparent);
}
.more summary {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: var(--tap-min);
  font-size: 13px;
  color: var(--text-2);
  cursor: pointer;
  list-style: none;
}
.more summary::-webkit-details-marker {
  display: none;
}
.more summary:hover {
  color: var(--text);
}
.more summary:focus-visible {
  outline: none;
  box-shadow: var(--ring);
  border-radius: 4px;
}
.more-chevron {
  transition: transform var(--dur-fast) var(--ease);
}
.more[open] .more-chevron {
  transform: rotate(90deg);
}
.more-body {
  padding-bottom: 12px;
}
.more-body > .row-desc {
  margin-top: 0;
}
.more-body .row {
  border-top: 1px solid color-mix(in srgb, var(--border) 70%, transparent);
  margin-top: 10px;
}
.action-row {
  display: flex;
  gap: 8px;
  align-items: center;
  flex-wrap: wrap;
}
.more-body .action-row + .row-desc {
  margin-top: 8px;
}

/* ================= 备份与同步 ================= */
.sync-bar {
  background: var(--surface-2);
  border-radius: var(--radius-lg);
  padding: 14px 14px 2px;
  margin: 8px 0 4px;
}
.sync-bar-main {
  display: flex;
  align-items: center;
  gap: 12px;
}
.sync-bar-icon {
  width: 38px;
  height: 38px;
  flex-shrink: 0;
  display: grid;
  place-items: center;
  border-radius: 10px;
  background: var(--success-soft);
  color: var(--success);
}
.sync-bar-icon.error {
  background: var(--danger-soft);
  color: var(--danger);
}
.sync-bar-text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.sync-status {
  font-size: 12.5px;
  color: var(--text-3);
  min-width: 0;
  overflow-wrap: anywhere;
}
.sync-status.error {
  color: var(--danger);
}
.sync-now {
  flex-shrink: 0;
  font-variant-numeric: tabular-nums;
}
.spinning {
  animation: sync-spin 1s linear infinite;
}
@keyframes sync-spin {
  to { transform: rotate(360deg); }
}
.sync-toggles {
  margin-top: 10px;
  border-top: 1px solid color-mix(in srgb, var(--border) 70%, transparent);
}
.transfer-entry {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 2px 4px;
  border-top: 1px solid color-mix(in srgb, var(--border) 70%, transparent);
  color: var(--text-2);
}
.transfer-entry:hover {
  text-decoration: none;
  color: var(--brand);
}
.transfer-entry .toggle-text {
  flex: 1;
  min-width: 0;
}
.transfer-entry-chevron {
  color: var(--text-3);
}
.sync-section {
  display: flex;
  flex-direction: column;
}
/* 已登录: 身份卡在最上, 其次同步状态; 未登录: 同步状态 (若有 WebDAV) 在前, 登录表单随后 */
.account-first .account-block {
  order: -1;
}
.account-first h2 {
  order: -2;
}
.account-first .sync-bar {
  margin-top: 0;
  margin-bottom: 8px;
}
.sync-block {
  padding: 16px 0;
}
.sync-block + .sync-block {
  border-top: 1px solid color-mix(in srgb, var(--border) 70%, transparent);
}
.webdav-block {
  padding-bottom: 6px;
}
.block-head .row-desc {
  margin-top: 2px;
}
.conn-card {
  display: flex;
  align-items: center;
  gap: 12px;
}
.conn-icon {
  width: 40px;
  height: 40px;
  flex-shrink: 0;
  display: grid;
  place-items: center;
  border-radius: 10px;
  background: var(--brand-light);
  color: var(--brand);
}
.conn-id {
  flex: 1;
  min-width: 0;
}
.conn-id .row-title {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.conn-chip {
  font-size: 11.5px;
  font-weight: 500;
  color: var(--success);
  background: var(--success-soft);
  border-radius: var(--radius-pill);
  padding: 0 8px;
  line-height: 20px;
}
.conn-sub {
  font-size: 13px;
  color: var(--text-2);
  margin-top: 2px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.conn-actions {
  display: flex;
  gap: 8px;
  flex-shrink: 0;
}
.sync-files {
  margin-top: 6px;
}
.dav-info {
  font-size: 12px;
  color: var(--success);
  margin-top: 6px;
  overflow-wrap: anywhere;
}
.dav-info.error {
  color: var(--danger);
}
.dav-providers {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
  margin-top: 12px;
}
.dav-provider {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 52px;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--card);
  color: var(--text-2);
  text-align: left;
  cursor: pointer;
  transition: border-color var(--dur-fast) var(--ease), background var(--dur-fast) var(--ease);
}
.dav-provider svg {
  flex-shrink: 0;
  color: var(--text-3);
}
.dav-provider:hover:not(:disabled) {
  border-color: var(--border-strong);
}
.dav-provider.active {
  border-color: var(--brand);
  background: var(--brand-soft);
  color: var(--text);
}
.dav-provider.active svg {
  color: var(--brand);
}
.dav-provider:focus-visible {
  outline: none;
  box-shadow: var(--ring);
}
.dav-provider:disabled {
  cursor: default;
  opacity: 0.7;
}
.dav-provider-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.dav-provider-name {
  font-size: 13.5px;
  font-weight: 550;
}
.dav-provider-hint {
  font-size: 11.5px;
  color: var(--text-3);
  margin-top: 1px;
}
.dav-form {
  margin-top: 14px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.dav-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}
.dav-error {
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--danger);
  background: var(--danger-soft);
  border-radius: var(--radius);
  padding: 8px 10px;
  overflow-wrap: anywhere;
}
.dav-notice {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin-top: 12px;
  padding: 10px 12px;
  border-radius: var(--radius);
  background: var(--warning-soft);
  color: var(--text-2);
  font-size: 13px;
  line-height: 1.55;
}
.dav-notice svg {
  flex-shrink: 0;
  margin-top: 2px;
  color: var(--warning);
}
.dav-submit {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.dav-connect {
  min-width: 112px;
}
.dav-stage {
  font-size: 12px;
  color: var(--text-3);
  min-width: 0;
  overflow-wrap: anywhere;
}

/* ================= AI ================= */
.ai-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 16px;
  margin: 14px 0 12px;
  font-size: 13px;
}
.ai-result {
  margin: -4px 0 12px;
}

/* ================= 网络 ================= */
.cors-desc {
  margin: 0 0 6px;
}
#settings-network .field {
  padding: 8px 0 14px;
}

/* ================= 弹层 ================= */
.confirm-modal {
  width: min(440px, 100%);
}
.modal-text {
  font-size: 13px;
  line-height: 1.7;
  color: var(--text-2);
  margin: 0 0 8px;
  overflow-wrap: anywhere;
}
.modal-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 16px;
}

/* ================= 论文 Agent / 代理 / 关于 (沿用) ================= */
.about-actions {
  display: flex;
  flex-shrink: 0;
  gap: 8px;
}
/* ================= 论文 Agent: 默认收起的分区 ================= */
.agents-heading {
  padding: 0;
}
.agents-toggle {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-height: 48px;
  padding: 6px 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  letter-spacing: inherit;
  text-transform: inherit;
  text-align: left;
  cursor: pointer;
  border-radius: var(--radius-sm);
}
.agents-toggle-title {
  flex-shrink: 0;
  transition: color var(--dur-fast) var(--ease);
}
.agents-toggle:hover .agents-toggle-title {
  color: var(--text-2);
}
.agents-toggle:focus-visible {
  outline: none;
  box-shadow: var(--ring);
}
.agents-summary {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  margin-left: auto;
  font-size: 12.5px;
  font-weight: 500;
  letter-spacing: 0;
  text-transform: none;
  color: var(--text-2);
  white-space: nowrap;
  transition: opacity var(--dur) var(--ease);
}
.agents-summary-engine {
  color: var(--text);
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
}
.agents-summary-sep {
  color: var(--text-3);
}
.agents-section.open .agents-summary {
  opacity: 0;
  visibility: hidden;
}
.agents-chevron {
  flex-shrink: 0;
  margin-right: -2px;
  color: var(--text-3);
  transition: transform var(--dur) var(--ease), color var(--dur-fast) var(--ease);
}
.agents-toggle:hover .agents-chevron {
  color: var(--text-2);
}
.agents-section.open .agents-chevron {
  transform: rotate(180deg);
}
.agents-section.open .agents-summary + .agents-chevron {
  margin-left: 0;
}
/* 展开动画: grid 行高 0fr → 1fr; 收起时 visibility:hidden 让内容离开 Tab 顺序与读屏 */
.agents-body {
  display: grid;
  grid-template-rows: 0fr;
  visibility: hidden;
  transition:
    grid-template-rows var(--dur-slow) var(--ease),
    visibility 0s linear var(--dur-slow);
}
.agents-section.open .agents-body {
  grid-template-rows: 1fr;
  visibility: visible;
  transition:
    grid-template-rows var(--dur-slow) var(--ease),
    visibility 0s linear 0s;
}
.agents-body-inner {
  min-height: 0;
  overflow: hidden;
}
.agents-intro {
  border-top: 1px solid color-mix(in srgb, var(--border) 70%, transparent);
}
.agents-intro .btn {
  flex-shrink: 0;
}

/* 统一状态点: 可用 / 不可用 / 检测中 / 未检测 */
.agent-dot {
  width: 7px;
  height: 7px;
  flex-shrink: 0;
  border-radius: 50%;
  background: var(--text-3);
}
.is-ready .agent-dot { background: var(--success); }
.is-unavailable .agent-dot { background: var(--warning); }
.is-checking .agent-dot { background: var(--brand); }
.is-unknown .agent-dot {
  background: transparent;
  box-shadow: inset 0 0 0 1.5px var(--text-3);
}

/* 引擎卡片: 单选, 选中的卡片用品牌色描边 */
.agent-engines {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 2px 0 4px;
}
.agent-engine {
  padding: 4px 12px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--card);
  transition:
    border-color var(--dur-fast) var(--ease),
    background var(--dur-fast) var(--ease),
    box-shadow var(--dur-fast) var(--ease);
}
.agent-engine:hover {
  border-color: var(--border-strong);
}
.agent-engine.selected {
  border-color: color-mix(in srgb, var(--brand) 55%, var(--border));
  background: color-mix(in srgb, var(--brand) 4%, var(--card));
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--brand) 18%, transparent);
}
.agent-engine-head {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 40px;
  cursor: pointer;
}
.agent-radio {
  width: 16px;
  height: 16px;
  margin: 0;
  flex-shrink: 0;
  accent-color: var(--brand);
  cursor: pointer;
}
.agent-radio:focus-visible {
  outline: none;
  box-shadow: var(--ring);
  border-radius: 50%;
}
.agent-engine-name {
  font-size: 14px;
  font-weight: 600;
  color: var(--text);
}
.agent-current {
  padding: 1px 7px;
  border-radius: var(--radius-pill);
  background: var(--brand-soft);
  color: var(--brand);
  font-size: 11px;
  font-weight: 600;
  line-height: 18px;
}
.agent-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-left: auto;
  padding: 2px 9px 2px 8px;
  border-radius: var(--radius-pill);
  background: var(--surface-2);
  color: var(--text-2);
  font-size: 12px;
  font-weight: 500;
  line-height: 18px;
  white-space: nowrap;
}
.agent-status.is-ready {
  background: var(--success-soft);
  color: var(--success);
}
.agent-engine.selected .agent-status.is-unavailable {
  background: var(--warning-soft);
  color: var(--warning);
}
.agent-path-row {
  display: flex;
  gap: 8px;
}
.agent-path-row .input {
  flex: 1;
  min-width: 0;
  height: var(--control-h-sm);
  font-size: 13px;
  font-family: var(--font-mono);
}
.agent-path-row .input::placeholder {
  font-family: var(--font);
}
.agent-path-row .btn {
  flex-shrink: 0;
  height: var(--control-h-sm);
}
.agent-engine-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 8px;
  margin-top: 8px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-3);
}
.agent-engine-meta code {
  min-width: 0;
  font-family: var(--font-mono);
  font-size: 11.5px;
  overflow-wrap: anywhere;
}
.agent-version {
  color: var(--text-2);
  font-variant-numeric: tabular-nums;
}
.agent-reason {
  flex-basis: 100%;
}
.agent-settings-note {
  display: flex;
  gap: 8px;
  margin: 8px 0 14px;
  padding: 10px 12px;
  border-radius: var(--radius);
  background: var(--surface-2);
  color: var(--text-2);
  font-size: 12px;
  line-height: 1.6;
}
.agent-settings-note svg {
  flex-shrink: 0;
  margin-top: 2px;
  color: var(--text-3);
}
.proxy-input {
  width: 100%;
  margin-top: 8px;
}
.proxy-grid {
  display: flex;
  gap: 8px;
  margin-top: 8px;
}
.proxy-grid .input:first-child,
.proxy-grid .app-select-trigger {
  width: 200px;
  flex-shrink: 0;
}
.proxy-grid .input {
  flex: 1;
  min-width: 0;
}
.proxy-grid .port {
  width: 110px;
  flex: none;
}
.proxy-current {
  margin-top: 8px;
  font-size: 12px;
  color: var(--text-3);
}
.proxy-result {
  margin-top: 6px;
  font-size: 13px;
}
.app-identity {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 14px;
  padding: 6px 0 14px;
}
.app-icon {
  width: 56px;
  height: 56px;
  border-radius: 14px;
  flex-shrink: 0;
}
.app-meta {
  flex: 1;
  min-width: 0;
}
.app-name {
  font-size: 16px;
  font-weight: 600;
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.version-chip {
  font-size: 12px;
  font-weight: 500;
  color: var(--brand);
  background: var(--brand-light);
  border-radius: 999px;
  padding: 1px 10px;
}
.env-chip {
  font-size: 12px;
  font-weight: 400;
  color: var(--text-3);
  background: var(--bg);
  border-radius: 999px;
  padding: 1px 10px;
}
.app-tagline {
  font-size: 12px;
  color: var(--text-3);
  margin-top: 4px;
}
.update-state {
  font-size: 13px;
  padding: 8px 0;
  display: flex;
  align-items: center;
  gap: 6px;
}
.update-state.error {
  color: var(--danger);
}
.update-state.ok {
  color: var(--success);
}
.update-card {
  border: 1px solid var(--brand-light);
  background: linear-gradient(135deg, var(--brand-light), transparent 70%);
  border-radius: var(--radius);
  padding: 14px 16px;
  margin-bottom: 12px;
}
.update-head {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 15px;
}
.update-badge {
  font-size: 12px;
  color: var(--on-brand);
  background: var(--brand);
  border-radius: 999px;
  padding: 1px 10px;
}
.update-date {
  font-size: 12px;
  color: var(--text-3);
}
.update-notes {
  font-size: 12px;
  color: var(--text-2);
  line-height: 1.8;
  white-space: pre-wrap;
  word-break: break-word;
  font-family: inherit;
  max-height: 160px;
  overflow: auto;
  margin: 10px 0 0;
}
.update-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 12px;
}
.all-downloads {
  font-size: 12px;
  color: var(--text-3);
}
.all-downloads:hover {
  color: var(--brand);
}
.copy-link-btn {
  width: 26px;
  height: 26px;
  border: none;
  border-radius: 6px;
  background: none;
  color: var(--text-3);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin-left: -4px;
}
.copy-link-btn:hover {
  background: var(--bg);
  color: var(--brand);
}
.install-progress {
  font-size: 13px;
  color: var(--brand);
  margin-top: 10px;
}
.install-hint {
  font-size: 12px;
  color: var(--text-3);
  margin-left: 8px;
}
.install-done {
  font-size: 12px;
  color: var(--text-2);
  margin-top: 10px;
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.install-done code {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.install-tip {
  font-size: 12px;
  color: var(--text-3);
  margin-top: 10px;
  line-height: 1.7;
}
.star-callout {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px 16px;
  margin: 4px 0 16px;
  border: 1px solid var(--brand-light);
  border-radius: var(--radius);
  background: linear-gradient(135deg, var(--brand-light), var(--card) 72%);
}
.star-mark {
  width: 36px;
  height: 36px;
  flex-shrink: 0;
  display: grid;
  place-items: center;
  border-radius: 10px;
  background: var(--card);
  color: var(--warning);
  box-shadow: var(--shadow);
}
.star-copy {
  flex: 1;
  min-width: 0;
}
.star-title {
  color: var(--text);
  font-size: 14px;
  font-weight: 600;
}
.star-desc {
  color: var(--text-3);
  font-size: 12px;
  line-height: 1.6;
  margin-top: 2px;
}
.star-action {
  flex-shrink: 0;
  white-space: nowrap;
}
.about {
  border-top: 1px solid var(--border);
  padding-top: 12px;
}
.about p {
  font-size: 13px;
  line-height: 1.9;
  color: var(--text-2);
  margin-bottom: 8px;
}
.about-links {
  display: flex;
  gap: 16px;
}
.about-links a {
  color: var(--brand);
}
.muted {
  color: var(--text-3);
  font-size: 12px;
}

@media (prefers-reduced-motion: reduce) {
  .spinning { animation: none; }
  .switch-track, .switch-track::after, .more-chevron { transition: none; }
  .agents-body, .agents-section.open .agents-body, .agents-chevron, .agents-summary { transition: none; }
}

/* ================= 平板 / 窄窗口 ================= */
@media (max-width: 860px) {
  .dav-providers {
    grid-template-columns: 1fr 1fr;
  }
}

/* ================= 手机 ================= */
@media (max-width: 720px) {
  .settings {
    --nav-h: 56px;
  }
  h1 {
    margin: 2px 0 4px;
  }
  .settings-nav {
    margin: 0 calc(-1 * var(--page-x)) 8px;
    padding: 10px var(--page-x);
  }
  .nav-chip {
    height: 36px;
    padding: 0 14px;
    font-size: 13.5px;
  }
  .section {
    padding: 2px 16px 4px;
    margin-bottom: 12px;
  }
  h2 {
    padding-top: 14px;
  }

  /* 行: 文本在上, 分段控件 / 按钮组铺满在下; 单个小按钮 (.row-inline) 留在右侧 */
  .row {
    flex-direction: column;
    align-items: stretch;
    gap: 10px;
    padding: 14px 0;
  }
  .row.row-inline {
    flex-direction: row;
    align-items: center;
    gap: 12px;
  }
  .row .segmented {
    display: flex;
    width: 100%;
  }
  .row .segmented button {
    flex: 1;
    justify-content: center;
    height: 36px;
    padding: 0 8px;
    font-size: 14px;
  }
  .row-actions {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
    width: 100%;
  }
  .row-actions .btn,
  .row.row-inline > .btn {
    height: 40px;
  }
  .toggle-row {
    padding: 14px 0;
    min-height: 56px;
  }

  /* 表单: 单列, 输入框 16px 字号 (iOS 低于 16px 聚焦会放大页面), 44px 高 */
  .field-grid,
  .dav-grid {
    grid-template-columns: 1fr;
  }
  .settings .input {
    height: 44px;
    font-size: 16px;
  }
  .ai-actions .btn,
  .dav-connect {
    flex: 1;
    height: 44px;
  }
  .ai-actions .link-btn,
  .field-hint .link-btn {
    min-height: 36px;
  }
  .ai-actions {
    gap: 4px 16px;
  }
  .ai-actions .btn {
    flex-basis: 100%;
  }

  /* 同步状态: 「立即同步」换到下一行铺满 */
  .sync-bar {
    padding: 14px 14px 0;
  }
  .sync-bar-main {
    flex-wrap: wrap;
  }
  .sync-bar-main .sync-now {
    width: 100%;
    height: 44px;
  }
  .conn-card {
    flex-wrap: wrap;
  }
  .conn-actions {
    width: 100%;
    padding-left: 52px;
  }
  .conn-actions .btn {
    flex: 1;
    height: 36px;
  }
  .more-body .action-row {
    display: grid;
    grid-template-columns: 1fr;
  }
  .more-body .action-row .btn {
    height: 40px;
  }
  .dav-provider {
    min-height: 56px;
    padding: 10px;
    gap: 8px;
  }
  .dav-providers {
    grid-template-columns: 1fr 1fr;
  }
  .dav-submit .btn {
    height: 44px;
  }
  .modal-actions .btn {
    flex: 1;
    height: 44px;
  }

  /* 论文 Agent / 代理 (桌面专属, 窄窗口兜底) */
  .proxy-grid {
    flex-direction: column;
  }
  .proxy-grid .input,
  .proxy-grid .btn,
  .proxy-grid .input:first-child,
  .proxy-grid .app-select-trigger,
  .proxy-grid .port {
    flex: none;
    width: 100%;
  }
  .agent-path-row .input,
  .agent-path-row .btn {
    height: 40px;
  }
  .agent-path-row .input {
    font-size: 14px;
  }

  /* 关于: 按钮另起一行铺满, 不挤压应用名与简介 */
  .about-actions {
    width: 100%;
  }
  .about-actions .btn {
    flex: 1;
    height: 40px;
  }
  .star-callout {
    align-items: flex-start;
    flex-wrap: wrap;
  }
  .star-action {
    width: 100%;
    height: 40px;
  }
  .about-links a {
    display: inline-flex;
    align-items: center;
    min-height: 36px;
  }
}
/* ================= 手机: 分组列表 + 二级页 ================= */
.phone-settings h1 {
  margin: 4px 0 12px;
  font-size: 26px;
  font-weight: 700;
  letter-spacing: 0.02em;
}
.pl-account {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 14px;
  border: none;
  border-radius: var(--radius-xl);
  background: var(--card);
  box-shadow: var(--shadow-sm);
  color: var(--text);
  text-align: left;
}
.pl-account:active {
  background: var(--surface-2);
}
.pl-avatar {
  flex-shrink: 0;
  width: 48px;
  height: 48px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  background: var(--brand-soft);
  color: var(--brand);
  font-size: 20px;
  font-weight: 700;
}
.pl-text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.pl-account-title {
  font-size: 17px;
  font-weight: 700;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.pl-account-sub {
  margin-top: 2px;
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  color: var(--text-3);
}
.pl-account-sub.error {
  color: var(--danger);
}
.pl-dot {
  flex-shrink: 0;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--success);
}
.pl-sync {
  flex-shrink: 0;
  width: 40px;
  height: 40px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  background: var(--brand-soft);
  color: var(--brand);
}
.pl-sync.spinning svg {
  animation: pl-spin 1s linear infinite;
}
@keyframes pl-spin {
  to { transform: rotate(360deg); }
}
.pl-label {
  padding: 20px 4px 6px;
  font-size: 13px;
  color: var(--text-3);
}
.pl-foot {
  margin: 0;
  padding: 6px 4px 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-3);
}
.pl-group {
  border-radius: var(--radius-xl);
  background: var(--card);
  box-shadow: var(--shadow-sm);
  overflow: hidden;
}
.pl-row {
  position: relative;
  width: 100%;
  min-height: 52px;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 14px;
  border: none;
  background: none;
  color: var(--text);
  text-align: left;
  text-decoration: none;
  cursor: pointer;
}
.pl-row + .pl-row::before {
  content: '';
  position: absolute;
  top: 0;
  left: 58px;
  right: 0;
  height: 1px;
  background: var(--border);
}
.pl-row:active {
  background: var(--surface-2);
}
.pl-row:focus-visible,
.pl-account:focus-visible {
  outline: none;
  box-shadow: inset var(--ring);
}
.pl-sub {
  padding-left: 58px;
}
.pl-ico {
  flex-shrink: 0;
  width: 32px;
  height: 32px;
  border-radius: 9px;
  display: grid;
  place-items: center;
}
.tone-brand { background: var(--brand-soft); color: var(--brand); }
.tone-success { background: var(--success-soft); color: var(--success); }
.tone-warning { background: var(--warning-soft); color: var(--warning); }
.tone-danger { background: var(--danger-soft); color: var(--danger); }
.tone-purple { background: color-mix(in srgb, var(--brand) 12%, var(--danger-soft)); color: color-mix(in srgb, var(--brand) 55%, var(--danger)); }
.tone-gray { background: var(--surface-2); color: var(--text-2); }
.tone-ink { background: var(--text); color: var(--bg); }
.pl-app-icon {
  flex-shrink: 0;
  width: 32px;
  height: 32px;
  border-radius: 9px;
}
.pl-title {
  font-size: 15px;
  line-height: 1.35;
}
.pl-desc {
  margin-top: 2px;
  font-size: 12px;
  line-height: 1.4;
  color: var(--text-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pl-value {
  flex-shrink: 0;
  max-width: 40%;
  font-size: 14px;
  color: var(--text-3);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.pl-badge {
  flex-shrink: 0;
  padding: 0 8px;
  border-radius: var(--radius-pill);
  background: var(--danger);
  color: var(--on-brand);
  font-size: 12px;
  line-height: 20px;
}
.pl-chev {
  flex-shrink: 0;
  color: var(--text-3);
  opacity: 0.7;
}
.pl-busy {
  margin-top: 8px;
}
.pl-end {
  height: 8px;
}
.pl-navbar {
  position: sticky;
  top: 0;
  z-index: 3;
  display: flex;
  align-items: center;
  height: 52px;
  margin: calc(-1 * var(--page-top)) calc(-1 * var(--page-x)) 12px;
  padding: 0 4px;
  background: color-mix(in srgb, var(--bg) 88%, transparent);
  -webkit-backdrop-filter: blur(14px);
  backdrop-filter: blur(14px);
  box-shadow: 0 1px 0 var(--border);
}
.pl-back {
  position: relative;
  z-index: 1;
  height: 44px;
  display: inline-flex;
  align-items: center;
  padding: 0 10px 0 4px;
  border: none;
  border-radius: var(--radius);
  background: none;
  color: var(--brand);
  font-size: 15px;
}
.pl-back:active {
  background: var(--brand-soft);
}
.pl-navtitle {
  position: absolute;
  left: 50%;
  transform: translateX(-50%);
  max-width: 50%;
  font-size: 16px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
/* 二级页: 返回栏已经写了分区名, 卡片里的分区标题不再重复 */
.phone-sub .section > h2 {
  display: none;
}
.phone-sub .section {
  padding-top: 6px;
}

/* 手机设置的选择面板 (AppModal 内容) */
.ps-list {
  padding: 6px 0 10px;
}
.ps-row {
  width: 100%;
  min-height: 56px;
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 10px 20px;
  border: none;
  background: none;
  color: var(--text);
  text-align: left;
  font-size: 15px;
}
.ps-row:active:not(:disabled),
.ps-row:focus-visible {
  background: var(--surface-2);
  outline: none;
}
.ps-row:disabled {
  opacity: 0.5;
}
.ps-ico {
  flex-shrink: 0;
  width: 38px;
  height: 38px;
  border-radius: 10px;
  display: grid;
  place-items: center;
  background: var(--surface-2);
  color: var(--text-2);
}
.ps-ico.brand {
  background: var(--brand-soft);
  color: var(--brand);
}
.ps-label {
  flex: 1;
  min-width: 0;
}
.ps-tick {
  color: var(--brand);
  visibility: hidden;
}
.ps-row.on .ps-tick {
  visibility: visible;
}
.ps-row.on .ps-label {
  color: var(--brand);
  font-weight: 600;
}
.ps-goals {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 8px;
  padding: 8px 20px 16px;
}
.ps-goals button {
  height: 44px;
  border: none;
  border-radius: var(--radius-lg);
  background: var(--surface-2);
  color: var(--text);
  font-size: 15px;
  font-variant-numeric: tabular-nums;
}
.ps-goals button.on {
  background: var(--brand);
  color: var(--on-brand);
  font-weight: 600;
}
@media (prefers-reduced-motion: reduce) {
  .pl-sync.spinning svg {
    animation: none;
  }
}

/* Desktop settings use one compact navigation rail and consistent setting rows. */
.settings--desktop{display:grid;grid-template-columns:176px minmax(0,1fr);max-width:1120px;gap:24px;align-items:start}
.settings--desktop>h1{font-size:24px;font-weight:600;padding:0;margin:0 0 4px}
.settings--desktop .settings-nav{padding:4px;background:transparent;border:0;border-radius:0;gap:2px}
.settings--desktop .nav-chip{min-height:36px;padding:8px 12px;font-size:14px;border-radius:6px;font-weight:400}
.settings--desktop .nav-chip.active{background:var(--surface-2);color:var(--brand);font-weight:600;box-shadow:inset 3px 0 var(--brand)}
.settings--desktop>.section{padding:0 24px 24px;background:var(--card);border:1px solid var(--border);border-radius:10px;box-shadow:none}
.settings--desktop h2{font-size:18px;font-weight:600;padding:24px 0 16px;margin:0;border-bottom:1px solid var(--border)}
.settings--desktop .row,.settings--desktop .toggle-row{padding:18px 0;min-height:68px;gap:20px}
.settings--desktop .row-title{display:flex;align-items:center;font-size:14px;font-weight:500;line-height:1.5}
.settings--desktop .row-desc,.settings--desktop .section-desc{font-size:13px;line-height:1.6}
.settings--desktop .row-actions{gap:8px;justify-content:flex-end;flex-wrap:wrap}
.settings--desktop .btn{width:auto;min-height:36px;border-radius:6px;padding:7px 12px;font-size:13px;font-weight:500}
.settings--desktop .input{min-height:36px;border-radius:6px;font-size:13px}
.settings--desktop .section-desc{margin:14px 0 0}.settings--desktop .data-tabs{margin:20px 0 4px;padding:0;border:0;border-bottom:1px solid var(--border);background:transparent;border-radius:0;width:100%;gap:20px}
.settings--desktop .data-tabs button{padding:12px 0;border-radius:0;border-bottom:2px solid transparent;font-size:14px;color:var(--text-3)}
.settings--desktop .data-tabs button[aria-selected="true"]{box-shadow:none;border-bottom-color:var(--brand);background:transparent;color:var(--brand)}
.settings--desktop .sync-block{padding-top:20px}.settings--desktop .sync-bar{box-shadow:none;background:var(--surface);border:1px solid var(--border);border-radius:8px;margin-top:20px}
.settings--desktop .dav-providers{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.settings--desktop .dav-provider{box-shadow:none;border-radius:6px;padding:12px}
.settings--desktop .dav-form{margin-top:20px}.settings--desktop .dav-grid{gap:16px}
.appearance-options{display:flex;gap:10px}.appearance-options button{display:grid;gap:8px;justify-items:center;min-width:96px;padding:8px;border:1px solid var(--border);border-radius:8px;background:transparent;color:var(--text-2);font-size:12px;cursor:pointer}
.appearance-options button.active{border-color:var(--brand);color:var(--brand)}.appearance-preview{width:80px;height:44px;border:1px solid #c9cdd3;border-radius:4px;background:#f5f6f8;display:grid;grid-template-columns:16px 1fr;gap:4px;padding:5px}.appearance-preview span:first-child{grid-row:1/3;background:#d5d9df;border-radius:2px}.appearance-preview span:not(:first-child){background:white;border-radius:2px}.appearance-preview[data-theme=dark]{background:#20242b;border-color:#555d6a}.appearance-preview[data-theme=dark] span:first-child{background:#3e4654}.appearance-preview[data-theme=dark] span:not(:first-child){background:#667080}.appearance-preview[data-theme=system]{background:linear-gradient(90deg,#f5f6f8 50%,#20242b 50%)}
.settings--desktop .legacy-backup{margin-top:20px;font-size:13px;color:var(--text-3)}.settings--desktop .legacy-backup summary{cursor:pointer;padding:12px 0}
.settings--desktop :deep(.provider-config),.settings--desktop :deep(.ai-provider-config){box-shadow:none}
@media(max-width:1100px){.settings--desktop{grid-template-columns:144px minmax(0,1fr);gap:16px}.settings--desktop>.section{padding:0 20px 20px}.settings--desktop .row{flex-wrap:wrap}.appearance-options button{min-width:80px}.appearance-preview{width:64px}}
@media(max-width:720px){.settings--desktop{grid-template-columns:120px minmax(0,1fr);gap:12px}.settings--desktop .settings-nav{grid-column:1;grid-row:2;position:sticky;top:12px;display:flex;max-height:calc(100dvh - 90px)}.settings--desktop>.section{grid-column:2;grid-row:2;padding:0 14px 16px}.settings--desktop .nav-chip{font-size:13px;padding:8px}.settings--desktop .row,.settings--desktop .toggle-row{gap:12px}.settings--desktop .row-actions{justify-content:flex-start}.appearance-options{flex-wrap:wrap}.settings--desktop .data-tabs{gap:12px;flex-wrap:wrap}.settings--desktop .data-tabs button{flex:none}.settings--desktop .dav-providers{grid-template-columns:1fr}}
</style>
