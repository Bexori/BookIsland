<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { useSettings } from '../../stores/settings'
import { useLibrary } from '../../stores/library'
import { t } from '../../i18n'
import { acquireBackupActivity, backupActivity } from '../../services/backupActivity.ts'
import { cloudBackupConnection, cloudBackupConfigured, cloudBackupErrorText, cloudBackupState, loadCloudBackupHistory, prepareCloudBackupRestore, runCloudBackup } from '../../services/cloudBackup'
import SettingsHelp from './SettingsHelp.vue'
import SettingsRow from './SettingsRow.vue'
import DriveConnectionsDialog from './DriveConnectionsDialog.vue'
import { backupPreferences, CloudBackupError, type Snapshot } from '../../services/cloudBackupCore.ts'
import { waitForSync } from '../../services/sync/shared.ts'
import type { MigrationOptions, MigrationResult } from '../../services/backup'
import MigrationDialog from '../MigrationDialog.vue'
const props=withDefaults(defineProps<{unifiedActions?:boolean;localBusy?:boolean;desktop?:boolean}>(),{unifiedActions:false,localBusy:false,desktop:false})
const emit=defineEmits<{export:[];import:[]}>()
const destination=ref('local'),restoreSource=ref('file'),managerOpen=ref(false)
const settings=useSettings(),library=useLibrary(),state=cloudBackupState
const connection=computed(()=>cloudBackupConnection())
const configured=computed(()=>cloudBackupConfigured()),uiBusy=ref(false),restoring=ref(false)
const error=ref(''),saved=ref(false),items=ref<Snapshot[]>([]),historyOpen=ref(false),historyWarning=ref(false),deviceFilter=ref('all')
const pending=shallowRef<Awaited<ReturnType<typeof prepareCloudBackupRestore>>>(),result=shallowRef<MigrationResult>()
let abort:AbortController|undefined,releaseRestore:(()=>void)|undefined,disposed=false
const occupied=computed(()=>!!backupActivity.kind||uiBusy.value||state.running)
const devices=computed(()=>[...new Map(items.value.map(item=>[item.deviceId,item.deviceName])).entries()])
const filtered=computed(()=>deviceFilter.value==='all'?items.value:items.value.filter(item=>item.deviceId===deviceFilter.value))
const formatTime=(at:number)=>at?new Intl.DateTimeFormat(settings.language==='en'?'en':'zh-CN',{dateStyle:'short',timeStyle:'short'}).format(at):t('cloudBackup.never')
const formatSize=(bytes:number)=>bytes>=1073741824?(bytes/1073741824).toFixed(1)+' GB':(bytes/1048576).toFixed(1)+' MB'
const phase=computed(()=>state.progress || (state.phase?t('cloudBackup.phase.'+state.phase):''))
watch(()=>settings.cloudBackup.useSync,on=>{error.value='';saved.value=false;if(!on&&!configured.value)managerOpen.value=true})
function selectConnection(id:string){settings.cloudBackup.enabled=false;settings.cloudBackup.useSync=id==='sync';settings.cloudBackup.connectionId=id==='sync'?'':id;settings.cloudBackup.url='';settings.cloudBackup.user='';settings.cloudBackup.pass='';managerOpen.value=false}
async function history(){
 if(occupied.value)return
 abort?.abort();abort=new AbortController();const signal=abort.signal;uiBusy.value=true;error.value='';historyOpen.value=true
 try{const got=await loadCloudBackupHistory(signal);if(!disposed&&!signal.aborted){items.value=got.items;historyWarning.value=got.warnings.length>0}}
 catch(e){if(!signal.aborted)error.value=cloudBackupErrorText(e)}finally{if(!disposed)uiBusy.value=false}
}
async function runNow(){error.value='';saved.value=false;await runCloudBackup(false);if(historyOpen.value&&!state.lastError)await history()}
async function closePreview(){const held=pending.value;pending.value=undefined;result.value=undefined;await held?.dispose().catch(()=>{});releaseRestore?.();releaseRestore=undefined}
async function preview(record:Snapshot){
 const release=acquireBackupActivity('local');if(!release)return
 releaseRestore=release;abort?.abort();abort=new AbortController();const signal=abort.signal;uiBusy.value=true;error.value=''
 try{await waitForSync();const downloaded=await prepareCloudBackupRestore(record,signal);if(disposed||signal.aborted){await downloaded.dispose();release();releaseRestore=undefined;return}pending.value=downloaded}
 catch(e){release();releaseRestore=undefined;if(!signal.aborted)error.value=cloudBackupErrorText(e)}
 finally{if(!disposed)uiBusy.value=false}
}
async function restore(options:MigrationOptions){
 const held=pending.value;if(!held)return
 pending.value=undefined;uiBusy.value=true;restoring.value=true
 try{await waitForSync();result.value=await held.prepared.restore(options);await library.refresh()}
 catch(e){error.value=e instanceof CloudBackupError?cloudBackupErrorText(e):String((e as Error)?.message??t('cloudBackup.err.local'))}
 finally{await held.dispose().catch(()=>{});releaseRestore?.();releaseRestore=undefined;uiBusy.value=false;restoring.value=false}
}
watch(()=>[connection.value.url,connection.value.user,connection.value.pass,settings.cloudBackup.useSync],()=>{abort?.abort();items.value=[];historyOpen.value=false;deviceFilter.value='all';if(pending.value)void closePreview()})
onBeforeUnmount(()=>{disposed=true;abort?.abort();if(pending.value)void closePreview()})
</script>
<template>
 <div :class="['cloud-backup',{'cloud-backup--desktop':props.desktop}]" data-cloud-backup>
  <div v-if="props.unifiedActions&&props.desktop" class="desktop-backup-actions">
   <SettingsRow :title="t('backup.create')" :help="t('settings.backupDesc')"><select v-model="destination" data-backup-destination :aria-label="t('backup.destination')" :disabled="occupied||props.localBusy"><option value="local">{{ t('backup.localFile') }}</option><option value="cloud">{{ t('backup.drive') }}</option></select><button class="btn btn-primary" :disabled="occupied||props.localBusy||(destination==='cloud'&&!configured)" :data-cloud-run="destination==='cloud'?'':undefined" data-backup-create @click="destination==='local'?emit('export'):runNow()">{{ destination==='local'?t('settings.exportBackup'):t('cloudBackup.runNow') }}</button></SettingsRow>
   <SettingsRow :title="t('backup.restore')" :description="t('backup.restoreHint')"><select v-model="restoreSource" data-restore-source :aria-label="t('backup.source')" :disabled="occupied||props.localBusy"><option value="file">{{ t('backup.localFile') }}</option><option value="cloud">{{ t('cloudBackup.history') }}</option></select><button class="btn" :disabled="occupied||props.localBusy||(restoreSource==='cloud'&&!configured)" :data-cloud-history="restoreSource==='cloud'?'':undefined" @click="restoreSource==='file'?emit('import'):history()">{{ restoreSource==='file'?t('settings.importBackup'):t('cloudBackup.history') }}</button></SettingsRow>
  </div>
  <div v-else-if="props.unifiedActions" class="backup-toolbar">
   <h3>{{ t('backup.create') }}</h3>
   <label>{{ t('backup.destination') }}<select v-model="destination" data-backup-destination :disabled="occupied||props.localBusy"><option value="local">{{ t('backup.localFile') }}</option><option value="cloud">{{ t('backup.drive') }}</option></select></label>
   <button class="btn btn-primary" :disabled="occupied||props.localBusy||(destination==='cloud'&&!configured)" :data-cloud-run="destination==='cloud'?'':undefined" data-backup-create @click="destination==='local'?emit('export'):runNow()">{{ destination==='local'?t('settings.exportBackup'):t('cloudBackup.runNow') }}</button>
   <h3>{{ t('backup.restore') }}</h3>
   <label>{{ t('backup.source') }}<select v-model="restoreSource" data-restore-source :disabled="occupied||props.localBusy"><option value="file">{{ t('backup.localFile') }}</option><option value="cloud">{{ t('cloudBackup.history') }}</option></select></label>
   <button class="btn" :disabled="occupied||props.localBusy||(restoreSource==='cloud'&&!configured)"  :data-cloud-history="restoreSource==='cloud'?'':undefined" @click="restoreSource==='file'?emit('import'):history()">{{ restoreSource==='file'?t('settings.importBackup'):t('cloudBackup.history') }}</button>
   <p class="cloud-note">{{ t('backup.restoreHint') }}</p>
  </div>
  <h3>{{ t('cloudBackup.title') }} <SettingsHelp v-if="props.desktop" :text="t('cloudBackup.description')" /></h3><p v-if="!props.desktop" class="cloud-note">{{ t('cloudBackup.description') }}</p>
  <label class="cloud-target">{{ t('cloudBackup.target') }}<select v-model="settings.cloudBackup.useSync" :disabled="occupied" data-cloud-target><option :value="true">{{ t('cloudBackup.sameDrive') }}</option><option :value="false">{{ t('cloudBackup.otherDrive') }}</option></select></label>
  <div v-if="settings.cloudBackup.useSync" class="cloud-shared" data-cloud-shared>
   <p class="cloud-note">{{ t('cloudBackup.sharedHint') }}</p>
   <p v-if="configured" class="cloud-note">{{ connection.url }}</p>
   <router-link v-else class="btn" :to="{path:'/settings',query:{section:'sync',page:'sync'}}">{{ t('cloudBackup.connectDrive') }}</router-link>
  </div>
  <div v-else class="cloud-actions"><label class="cloud-target">{{ t('drive.connection') }}<select :value="settings.cloudBackup.connectionId||''" :disabled="occupied" data-backup-connection @change="selectConnection(($event.target as HTMLSelectElement).value)"><option disabled value="">{{ t('drive.choose') }}</option><option v-for="c in settings.backupConnections" :key="c.id" :value="c.id">{{ c.name }} · {{ c.url }}</option></select></label></div>
  <button type="button" class="btn" :disabled="occupied" data-drive-manage @click="managerOpen=true">{{ t('drive.manage') }}</button>
  <DriveConnectionsDialog :desktop="props.desktop" :start-new="!settings.backupConnections.length&&!settings.webdavUrl" v-if="managerOpen" @close="managerOpen=false" @selected="selectConnection" />
  <p v-if="saved" role="status">{{ t('cloudBackup.saved') }}</p>
  <label class="cloud-check"><input v-model="settings.cloudBackup.enabled" type="checkbox" :class="{'pc-auto-switch':props.desktop}" :role="props.desktop?'switch':undefined" :aria-label="t('cloudBackup.enabled')" :disabled="!configured||uiBusy" data-cloud-enable />{{ t('cloudBackup.enabled') }}</label>
  <p v-if="props.desktop" class="cloud-note">{{ t('pc.backupRuntime') }}</p>
  <details v-if="props.desktop" class="pc-schedule" :open="settings.cloudBackup.enabled"><summary>{{ t('pc.backupSchedule') }}<span>{{ t('cloudBackup.hours',{n:settings.cloudBackup.intervalHours}) }} · {{ t('cloudBackup.copies',{n:settings.cloudBackup.keep}) }}</span></summary>
  <div class="cloud-options">
   <label>{{ t('cloudBackup.interval') }}<select v-model.number="settings.cloudBackup.intervalHours" :disabled="!configured||occupied" data-cloud-interval><option v-for="hours in [1,6,12,24]" :key="hours" :value="hours">{{ t('cloudBackup.hours',{n:hours}) }}</option></select></label>
   <label>{{ t('cloudBackup.retention') }}<select v-model.number="settings.cloudBackup.keep" :disabled="!configured||occupied" data-cloud-keep><option v-for="n in [1,3,5,10,20]" :key="n" :value="n">{{ t('cloudBackup.copies',{n}) }}</option></select></label>
  </div>
  </details>
  <template v-else>  <div class="cloud-options">
   <label>{{ t('cloudBackup.interval') }}<select v-model.number="settings.cloudBackup.intervalHours" :disabled="!configured||occupied" data-cloud-interval><option v-for="hours in [1,6,12,24]" :key="hours" :value="hours">{{ t('cloudBackup.hours',{n:hours}) }}</option></select></label>
   <label>{{ t('cloudBackup.retention') }}<select v-model.number="settings.cloudBackup.keep" :disabled="!configured||occupied" data-cloud-keep><option v-for="n in [1,3,5,10,20]" :key="n" :value="n">{{ t('cloudBackup.copies',{n}) }}</option></select></label>
  </div>
</template>
  <p v-if="props.desktop" class="cloud-note">{{ t('pc.backupScope') }}</p>
  <details v-if="props.desktop" class="pc-backup-details"><summary>{{ t('pc.backupDetails') }}</summary><p class="cloud-note">{{ t('cloudBackup.lifecycle') }}</p><p class="cloud-note">{{ t('cloudBackup.exclusions') }}</p></details><template v-else><p class="cloud-note">{{ t('cloudBackup.lifecycle') }}</p><p class="cloud-note">{{ t('cloudBackup.exclusions') }}</p></template>
  <div v-if="props.desktop" class="pc-backup-status"><span>{{ t('cloudBackup.lastSuccess') }}</span><strong>{{ formatTime(state.lastSuccessAt) }}</strong></div><p v-else>{{ t('cloudBackup.lastSuccess') }}：{{ formatTime(state.lastSuccessAt) }}</p>
  <p v-if="state.lastSuccessAt&&settings.cloudBackup.enabled" class="cloud-note">{{ t('cloudBackup.nextDue',{time:formatTime(state.lastSuccessAt+backupPreferences(settings.cloudBackup).intervalHours*3600000)}) }}</p>
  <p v-if="state.running" role="status">{{ phase }}</p>
  <p v-if="state.notice==='targetChanged'" class="cloud-note">{{ t('cloudBackup.targetChanged') }}</p><p v-if="state.notice==='busy'" class="cloud-note">{{ t('cloudBackup.operationBusy') }}</p>
  <p v-if="state.cleanupWarning" class="cloud-note">{{ t('cloudBackup.cleanupWarning') }}</p>
  <p v-if="state.lastError" class="cloud-error" role="alert">{{ t('cloudBackup.err.'+state.lastError) }}<span v-if="settings.cloudBackup.enabled"> · {{ t('cloudBackup.retryAt',{time:formatTime(state.retryAt)}) }}</span></p>
  <p v-if="error" class="cloud-error" role="alert">{{ error }}</p>
  <div v-if="!props.unifiedActions" class="cloud-actions"><button class="btn btn-primary" type="button" :disabled="!configured||occupied" data-cloud-run @click="runNow">{{ t('cloudBackup.runNow') }}</button><button class="btn" type="button" :disabled="!configured||occupied" data-cloud-history @click="history">{{ t('cloudBackup.history') }}</button></div>
  <template v-if="historyOpen">
   <label v-if="devices.length>1" class="cloud-device">{{ t('cloudBackup.device') }}<select v-model="deviceFilter"><option value="all">{{ t('cloudBackup.allDevices') }}</option><option v-for="[id,name] in devices" :key="id" :value="id">{{ name }} · {{ id.slice(0,8) }}</option></select></label>
   <p v-if="historyWarning" class="cloud-note">{{ t('cloudBackup.historyWarning') }}</p><p v-if="!items.length&&!uiBusy" class="cloud-note">{{ t('cloudBackup.empty') }}</p>
   <ul class="cloud-history"><li v-for="item in filtered" :key="item.deviceId+item.id" data-cloud-item><div><strong>{{ formatTime(item.createdAt) }}</strong><p class="cloud-note">{{ item.deviceName }} · {{ item.deviceId.slice(0,8) }} · {{ formatSize(item.bytes) }} · {{ t('cloudBackup.bookCount',{n:item.books}) }}</p><p v-if="item.omitted||item.excludedPrivate" class="cloud-note">{{ t('cloudBackup.omitted',{cloud:item.omitted,private:item.excludedPrivate}) }}</p></div><button class="btn" type="button" :disabled="occupied" data-cloud-restore @click="preview(item)">{{ t('cloudBackup.restore') }}</button></li></ul>
  </template>
  <MigrationDialog v-if="pending||result" :preview="pending?.prepared.preview" :result="result" @close="closePreview" @confirm="restore" />
 </div>
</template>
<style scoped>
.backup-toolbar{display:grid;gap:12px;padding-bottom:20px;border-bottom:1px solid var(--border)}.cloud-backup{margin-top:24px;padding-top:20px;border-top:1px solid var(--border);display:grid;gap:12px;min-width:0}.cloud-backup h3,.cloud-backup p{margin:0}.cloud-note{font-size:13px;line-height:1.65;color:var(--text-3);overflow-wrap:anywhere}.cloud-error{color:var(--danger);font-size:13px;line-height:1.65;overflow-wrap:anywhere}.cloud-form{display:grid;gap:10px}.cloud-form label,.cloud-options label,.cloud-device,.cloud-target,.backup-toolbar label{display:grid;gap:6px;font-size:13px}.cloud-form input,.cloud-backup select{min-height:40px;width:100%;padding:8px 10px;border:1px solid var(--border);border-radius:var(--radius);background:var(--surface);color:var(--text)}.cloud-backup .cloud-check{display:flex;align-items:center;gap:8px;min-height:36px}.cloud-check input{width:auto;min-height:0}.cloud-actions{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.cloud-actions>.cloud-note{flex:1;min-width:120px}.cloud-options{display:grid;grid-template-columns:1fr 1fr;gap:12px}.cloud-history{list-style:none;margin:0;padding:0}.cloud-history li{display:flex;align-items:center;justify-content:space-between;gap:14px;padding:14px 0;border-top:1px solid var(--border)}.cloud-history li>div{min-width:0}.cloud-history .btn{flex-shrink:0}.cloud-backup .btn{min-height:40px}@media(max-width:420px){.cloud-options{grid-template-columns:1fr}.cloud-history li{align-items:flex-start;flex-wrap:wrap}}
.cloud-backup--desktop{margin:0;padding:0;border:0;gap:16px}.cloud-backup--desktop h3{font-size:14px;font-weight:600;margin-top:12px}.cloud-backup--desktop>.cloud-target,.cloud-backup--desktop>.cloud-check{display:grid;grid-template-columns:minmax(160px,1fr) minmax(200px,280px);gap:16px;align-items:center;font-size:14px;padding:12px 0}.cloud-backup--desktop>.cloud-check{display:flex;flex-direction:row-reverse;justify-content:space-between}.cloud-backup--desktop>.cloud-options{max-width:480px}.cloud-backup--desktop>[data-drive-manage]{justify-self:end;width:auto}.cloud-backup--desktop .cloud-shared{padding:12px 16px;background:var(--surface);border:1px solid var(--border);border-radius:6px}.cloud-backup--desktop .cloud-shared .cloud-note:first-child{display:none}.pc-backup-details{font-size:13px;color:var(--text-3)}.pc-backup-details summary{cursor:pointer;padding:8px 0}.pc-backup-details p{margin:8px 0}.cloud-backup--desktop .cloud-history{border:1px solid var(--border);border-radius:8px;padding:0 16px}.cloud-backup--desktop .cloud-history li:first-child{border-top:0}@media(max-width:900px){.cloud-backup--desktop>.cloud-target{grid-template-columns:1fr}.cloud-backup--desktop>.cloud-options{max-width:none}}
.cloud-backup--desktop input.pc-auto-switch{appearance:none;position:relative;width:36px;height:20px;min-height:20px;border:1px solid var(--border);border-radius:12px;background:var(--surface-2);cursor:pointer;flex-shrink:0;margin:0;transition:background .15s}.cloud-backup--desktop input.pc-auto-switch:before{content:'';position:absolute;left:2px;top:2px;width:14px;height:14px;border-radius:50%;background:var(--text-3);transition:transform .15s}.cloud-backup--desktop input.pc-auto-switch:checked{background:var(--brand);border-color:var(--brand)}.cloud-backup--desktop input.pc-auto-switch:checked:before{transform:translateX(16px);background:white}.cloud-backup--desktop input.pc-auto-switch:disabled{opacity:.45;cursor:not-allowed}.pc-schedule{border-top:1px solid var(--border);border-bottom:1px solid var(--border);padding:12px 0}.pc-schedule summary{display:flex;justify-content:space-between;gap:12px;cursor:pointer;font-size:14px}.pc-schedule summary span{font-size:13px;color:var(--text-3)}.pc-schedule .cloud-options{padding:16px 0 4px}.pc-backup-status{display:flex;justify-content:space-between;gap:16px;padding:12px 0;font-size:13px;color:var(--text-3)}.pc-backup-status strong{font-weight:400;color:var(--text-2)}
</style>
