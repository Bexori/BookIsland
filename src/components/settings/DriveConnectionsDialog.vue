<script setup lang="ts">
import { ref, computed, watch, onBeforeUnmount } from 'vue'
import { useRouter } from 'vue-router'
import AppModal from '../AppModal.vue'
import SettingsHelp from './SettingsHelp.vue'
import { useSettings } from '../../stores/settings'
import { t } from '../../i18n'
import { askConfirm } from '../../services/confirm'
import { acquireBackupActivity, backupActivity } from '../../services/backupActivity'
import { waitForSync } from '../../services/sync/shared'
import { saveBackupConnection, type DriveConnection } from '../../services/cloudBackupCore'
import { verifyWebdav, type WebdavDraft } from '../../services/webdav'
import { detectProvider, WEBDAV_PROVIDERS } from '../../services/webdavProviders'
const props=withDefaults(defineProps<{selectOnSave?:boolean;desktop?:boolean;startNew?:boolean}>(),{selectOnSave:true,desktop:false,startNew:false})
const emit=defineEmits<{close:[];selected:[id:string]}>()
const settings=useSettings(),router=useRouter(),editing=ref<string|null>(props.desktop?(props.startNew?'':null):(settings.backupConnections.length||settings.webdavUrl?null:'')),saving=ref(false),error=ref(''),name=ref(''),showPass=ref(false)
const draft=ref<WebdavDraft>({provider:'other',address:'',user:'',pass:''})
const checkedUrl=ref(''),checkedKey=ref(''),initial=ref('')
const fingerprint=computed(()=>JSON.stringify([draft.value.provider,draft.value.address,draft.value.user,draft.value.pass]))
const signature=computed(()=>JSON.stringify([name.value,fingerprint.value]))
initial.value=signature.value
const dirty=computed(()=>signature.value!==initial.value)
const verified=computed(()=>!!checkedUrl.value&&checkedKey.value===fingerprint.value)
const dialogTitle=computed(()=>!props.desktop||editing.value===null?t('drive.manage'):editing.value?t('pc.editConnection'):t('drive.add'))
watch(fingerprint,()=>{checkedUrl.value='';checkedKey.value='';error.value=''})
async function cancelEdit(){if(dirty.value&&!await askConfirm(t('pc.discardChanges')))return;editing.value=null;error.value='';checkedUrl.value=''}
async function requestClose(){if(saving.value)return;if(props.desktop&&editing.value!==null&&dirty.value&&!await askConfirm(t('pc.discardChanges')))return;emit('close')}
async function checkConnection(){const release=acquireBackupActivity('local');if(!release)return;saving.value=true;error.value='';try{await waitForSync();const url=await verifyWebdav(draft.value);if(disposed)return;checkedUrl.value=url;checkedKey.value=fingerprint.value}catch(e){error.value=String((e as Error)?.message??e)}finally{saving.value=false;release()}}
const busy=computed(()=>saving.value||!!backupActivity.kind)
let disposed=false;onBeforeUnmount(()=>{disposed=true})
function edit(item?:DriveConnection){editing.value=item?.id??'';name.value=item?.name??'';draft.value={provider:detectProvider(item?.url??'',item?.provider??'other'),address:item?.url??'',user:item?.user??'',pass:item?.pass??''};error.value='';checkedUrl.value='';checkedKey.value='';initial.value=signature.value}
async function save(){
 const release=acquireBackupActivity('local');if(!release)return
 saving.value=true;error.value=''
 try{await waitForSync();if(props.desktop&&!verified.value)return;const url=props.desktop?checkedUrl.value:await verifyWebdav(draft.value);if(disposed)return
 if(editing.value==='sync'){settings.webdavSyncAuto=false;settings.webdavUrl=url;settings.webdavUser=draft.value.user.trim();settings.webdavPass=draft.value.pass;settings.webdavProvider=draft.value.provider;if(props.selectOnSave)emit('selected','sync');emit('close');return}
 const sameMain=url.replace(/\/+$/,'')===settings.webdavUrl.trim().replace(/\/+$/,'')&&draft.value.user.trim()===settings.webdavUser.trim()&&draft.value.pass===settings.webdavPass
 const id=sameMain?'sync':saveBackupConnection(settings,{name:name.value.trim()||t('drive.connection'),url,user:draft.value.user,pass:draft.value.pass,provider:draft.value.provider},editing.value||undefined)
 if(props.selectOnSave)emit('selected',id)
 editing.value=null;emit('close')
 }catch(e){error.value=String((e as Error)?.message??e)}finally{saving.value=false;release()}
}
async function remove(item:DriveConnection){
 if(!await askConfirm(t('drive.removeWarning'),{danger:true}))return
 const release=acquireBackupActivity('local');if(!release)return
 try{await waitForSync();if(disposed)return
 if(settings.cloudBackup.connectionId===item.id){settings.cloudBackup.enabled=false;settings.cloudBackup.connectionId='';settings.cloudBackup.url='';settings.cloudBackup.user='';settings.cloudBackup.pass=''}
 settings.backupConnections=settings.backupConnections.filter(c=>c.id!==item.id)
 }finally{release()}
}
function mainConnection(){if(props.desktop){edit({id:'sync',name:t('drive.main'),url:settings.webdavUrl,user:settings.webdavUser,pass:settings.webdavPass,provider:settings.webdavProvider});return}emit('close');void router.push({path:'/settings',query:{section:'sync',page:'sync',dataTab:'sync'}})}
</script>
<template>
<AppModal :title="dialogTitle" :desktop="props.desktop" @close="requestClose">
 <div v-if="props.desktop" class="pc-drive" data-drive-manager>
  <template v-if="editing===null">
   <div class="pc-drive-heading"><span>{{ t('pc.savedConnections') }} <SettingsHelp :text="t('drive.localOnly')" /></span><button type="button" class="btn" data-drive-new @click="edit()">{{ t('drive.add') }}</button></div>
   <div v-if="!settings.webdavUrl&&!settings.backupConnections.length" class="pc-drive-empty"><strong>{{ t('pc.noConnections') }}</strong><p>{{ t('pc.addConnectionHint') }}</p></div>
   <div v-if="settings.webdavUrl" class="pc-drive-record"><div><strong>{{ t('drive.main') }}</strong><p>{{ settings.webdavUrl }}</p><span class="pc-usage">{{ t('pc.syncUsage') }}</span><span v-if="settings.cloudBackup.useSync" class="pc-usage">{{ t('cloudBackup.title') }}</span></div><button class="btn" :disabled="busy" @click="mainConnection">{{ t('common.edit') }}</button></div>
   <div v-for="item in settings.backupConnections" :key="item.id" class="pc-drive-record"><div><strong>{{ item.name }}</strong><p>{{ item.url }}</p><span v-if="!settings.cloudBackup.useSync&&settings.cloudBackup.connectionId===item.id" class="pc-usage">{{ t('cloudBackup.title') }}</span></div><button class="btn" :disabled="busy" @click="edit(item)">{{ t('common.edit') }}</button><button class="btn" :disabled="busy" @click="remove(item)">{{ t('common.delete') }}</button></div>
  </template>
  <form v-else id="pc-connection-form" class="pc-drive-form" @submit.prevent="save">
   <label>{{ t('drive.name') }}<input v-model="name" :disabled="busy" :readonly="editing==='sync'" maxlength="80" autocomplete="off" /></label>
   <label>{{ t('cloudBackup.provider') }}<select v-model="draft.provider" :disabled="busy" data-cloud-provider><option v-for="p in WEBDAV_PROVIDERS" :key="p.id" :value="p.id">{{ t('webdav.provider.'+p.id) }}</option></select></label>
   <label class="pc-full">{{ t('cloudBackup.address') }}<input v-model="draft.address" type="url" :disabled="busy" placeholder="https://dav.example.com/" data-cloud-url /></label>
   <label>{{ t('cloudBackup.user') }}<input v-model="draft.user" autocomplete="username" :disabled="busy" data-cloud-user /></label>
   <label>{{ t('cloudBackup.password') }}<span class="pc-password"><input v-model="draft.pass" :type="showPass?'text':'password'" autocomplete="new-password" :disabled="busy" data-cloud-password /><button type="button" :aria-label="t('cloudBackup.showPassword')" :aria-pressed="showPass" @click="showPass=!showPass"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/><path v-if="showPass" d="m3 3 18 18"/></svg></button></span></label>
   <p v-if="verified" class="pc-check-success pc-full" role="status">{{ t('pc.connectionChecked') }}</p>
   <p v-if="error" class="pc-check-error pc-full" role="alert">{{ error }}</p>
   <p v-if="editing&&dirty" class="pc-change-note pc-full">{{ t('drive.editWarning') }}</p>
  </form>
 </div>
 <div v-else class="drive-manager" data-drive-manager>
  <p class="muted">{{ t('drive.localOnly') }}</p>
  <div v-if="settings.webdavUrl" class="drive-item"><div><strong>{{ t('drive.main') }}</strong><p>{{ settings.webdavUrl }}</p><small>{{ t('drive.mainUsage') }}</small></div><button class="btn" :disabled="busy" @click="mainConnection">{{ t('common.edit') }}</button></div>
  <div v-for="item in settings.backupConnections" :key="item.id" class="drive-item"><div><strong>{{ item.name }}</strong><p>{{ item.url }}</p><small v-if="!settings.cloudBackup.useSync&&settings.cloudBackup.connectionId===item.id">{{ t('drive.backupUsage') }}</small></div><button class="btn" :disabled="busy" @click="edit(item)">{{ t('common.edit') }}</button><button class="btn" :disabled="busy" @click="remove(item)">{{ t('common.delete') }}</button></div>
  <button class="btn" :disabled="busy" data-drive-new @click="edit()">{{ t('drive.add') }}</button>
  <form v-if="editing!==null" class="drive-form" @submit.prevent="save">
   <p class="muted">{{ t('drive.editWarning') }}</p>
   <label>{{ t('drive.name') }}<input v-model="name" :disabled="busy" maxlength="80" /></label>
   <label>{{ t('cloudBackup.provider') }}<select v-model="draft.provider" :disabled="busy" data-cloud-provider><option v-for="p in WEBDAV_PROVIDERS" :key="p.id" :value="p.id">{{ t('webdav.provider.'+p.id) }}</option></select></label>
   <label>{{ t('cloudBackup.address') }}<input v-model="draft.address" type="url" :disabled="busy" data-cloud-url /></label>
   <label>{{ t('cloudBackup.user') }}<input v-model="draft.user" autocomplete="username" :disabled="busy" data-cloud-user /></label>
   <label>{{ t('cloudBackup.password') }}<input v-model="draft.pass" :type="showPass?'text':'password'" autocomplete="new-password" :disabled="busy" data-cloud-password /></label>
   <label class="drive-show"><input v-model="showPass" type="checkbox" />{{ t('cloudBackup.showPassword') }}</label>
   <p v-if="error" role="alert">{{ error }}</p>
   <button class="btn btn-primary" :disabled="busy" data-cloud-save>{{ t('cloudBackup.testSave') }}</button>
  </form>
 </div>
<template v-if="props.desktop" #footer><div class="pc-drive-footer"><button type="button" class="btn" :disabled="saving" @click="editing!==null?cancelEdit():requestClose()">{{ editing!==null?t('common.cancel'):t('common.close') }}</button><template v-if="editing!==null"><button type="button" class="btn" :disabled="busy" data-drive-check @click="checkConnection">{{ saving?t('pc.checking'):t('settings.testConnection') }}</button><button class="btn btn-primary" form="pc-connection-form" type="submit" :disabled="busy||!verified" data-cloud-save>{{ t('common.save') }}</button></template></div></template>
</AppModal>
</template>
<style scoped>
.drive-manager,.drive-form{display:grid;gap:14px;min-width:0}.drive-item{display:flex;align-items:center;gap:8px;border-bottom:1px solid var(--border);padding:12px 0}.drive-item>div{flex:1;min-width:0}.drive-item p,.drive-item small{margin:4px 0;overflow-wrap:anywhere;color:var(--text-3)}.drive-form label{display:grid;gap:6px}.drive-form input,.drive-form select{width:100%;min-height:40px;padding:8px;border:1px solid var(--border);background:var(--surface);color:var(--text);border-radius:var(--radius)}.drive-form .drive-show{display:flex;align-items:center}.drive-show input{width:auto;min-height:0}.drive-form [role=alert]{color:var(--danger)}
.pc-drive-heading,.pc-drive-record{display:flex;align-items:center;gap:12px}.pc-drive-heading{justify-content:space-between;margin-bottom:16px;color:var(--text-2);font-size:14px}.pc-drive-record{padding:16px 0;border-top:1px solid var(--border)}.pc-drive-record>div{flex:1;min-width:0}.pc-drive-record p{margin:6px 0;color:var(--text-3);font-size:13px;overflow-wrap:anywhere}.pc-usage{display:inline-block;font-size:12px;color:var(--text-2);background:var(--surface-2);padding:3px 8px;border-radius:4px;margin-right:6px}.pc-drive-empty{padding:32px 16px;text-align:center;background:var(--surface);border-radius:8px}.pc-drive-empty p{color:var(--text-3);font-size:13px;margin-bottom:0}.pc-drive-form{display:grid;grid-template-columns:1fr 1fr;gap:20px 16px}.pc-drive-form label{display:grid;gap:8px;font-size:13px;font-weight:500;min-width:0}.pc-full{grid-column:1/-1}.pc-drive-form input,.pc-drive-form select{width:100%;min-width:0;height:40px;padding:8px 12px;border:1px solid var(--border);border-radius:6px;background:var(--surface);color:var(--text);font:inherit;font-weight:400}.pc-password{position:relative}.pc-password input{padding-right:40px}.pc-password button{position:absolute;right:4px;top:4px;width:32px;height:32px;border:0;background:transparent;color:var(--text-3);cursor:pointer;display:grid;place-items:center}.pc-drive-footer{display:flex;justify-content:flex-end;gap:8px}.pc-drive-footer .btn{min-width:80px;min-height:36px}.pc-check-success{color:var(--success,#21854b)}.pc-check-error{color:var(--danger)}.pc-change-note{font-size:13px;line-height:1.6;background:var(--surface-2);padding:12px;border-radius:6px}.pc-drive-form p{margin:0}.pc-drive-form :focus-visible{outline:2px solid var(--brand);outline-offset:2px}@media(max-width:640px){.pc-drive-form{grid-template-columns:1fr}.pc-drive-record{flex-wrap:wrap}.pc-drive-record>div{flex-basis:100%}}
</style>
