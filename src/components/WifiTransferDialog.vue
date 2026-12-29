<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import AppModal from './AppModal.vue'
import { wifiTransfer as transfer,startWifiTransfer,stopWifiTransfer } from '../services/wifiTransfer'
import { askConfirm } from '../services/confirm'
import { t } from '../i18n'
import { copyText } from '../services/shareOut'
const emit=defineEmits<{close:[]}>(),closing=ref(false)
async function close(){if(closing.value)return;if(transfer.info&&!await askConfirm(t('wifi.closeConfirm')))return;closing.value=true;try{await stopWifiTransfer();emit('close')}catch(error){transfer.error=String(error)}finally{closing.value=false}}
const labels:Record<string,string>={queued:'wifi.received',importing:'wifi.importing',done:'wifi.done',duplicate:'wifi.duplicate',failed:'wifi.failed',cancelled:'common.cancel'}
onBeforeUnmount(()=>{void stopWifiTransfer().catch(error=>console.warn('[Wi-Fi transfer cleanup]',error))})
</script>
<template><AppModal :title="t('wifi.title')" @close="close"><div class="wifi-transfer" data-wifi-transfer>
 <p>{{t('wifi.desc')}}</p>
 <button v-if="!transfer.info" class="btn btn-primary" :disabled="transfer.busy" @click="startWifiTransfer">{{t('wifi.start')}}</button>
 <template v-else><div class="wifi-code"><small>{{t('wifi.code')}}</small><strong>{{transfer.info.code}}</strong></div>
 <label>{{t('wifi.address')}}</label><div v-for="address in transfer.info.addresses" :key="address" class="wifi-address"><code>{{address}}</code><button class="btn btn-sm" @click="copyText(address)">{{t('common.copy')}}</button></div>
 <small>{{t('wifi.limit')}}</small><p v-if="!transfer.jobs.length">{{t('wifi.waiting')}}</p>
 <button class="btn" :disabled="closing" @click="close">{{t('wifi.stop')}}</button>
 </template>
 <p class="wifi-hint">{{t('wifi.keepOpen')}}</p><p v-if="transfer.error" role="alert">{{transfer.error}}</p>
 <ul v-if="transfer.jobs.length"><li v-for="job in transfer.jobs" :key="job.id"><span>{{job.name}}</span><small>{{t(labels[job.status]??'wifi.received')}}<template v-if="job.message"> · {{job.message}}</template></small></li></ul>
 </div></AppModal></template>
<style scoped>.wifi-transfer{display:grid;gap:18px;padding:20px;background:var(--bg)}.wifi-transfer p{margin:0;line-height:1.7;color:var(--text-2)}.wifi-code{padding:20px;border-radius:14px;background:var(--card);display:grid;gap:8px;text-align:center}.wifi-code strong{font-size:34px;letter-spacing:8px}.wifi-address{display:flex;gap:8px;align-items:center;justify-content:space-between;padding:12px;background:var(--card);border:1px solid var(--border);border-radius:10px;min-width:0}.wifi-address code{overflow-wrap:anywhere;font-size:14px}.wifi-hint,small{font-size:12px;color:var(--text-2)}.wifi-transfer [role=alert]{color:var(--danger,#b42318)}ul{list-style:none;padding:0;margin:0;max-height:240px;overflow:auto}li{display:grid;gap:6px;border-bottom:1px solid var(--border);padding:12px 0}li span{overflow-wrap:anywhere}</style>
