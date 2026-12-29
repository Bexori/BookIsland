<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { listeningLog } from '../services/listeningLog'
import { localDay, type DailyMap } from '../services/readingLog'
import { formatReadingTime } from '../composables/useReadingTimer'
import { t } from '../i18n'
const daily=ref<DailyMap>({}),error=ref(false)
async function reload(){try{daily.value=await listeningLog.loadDaily();error.value=false}catch{error.value=true}}
const today=computed(()=>daily.value[localDay()]?.seconds??0)
const total=computed(()=>Object.values(daily.value).reduce((s,d)=>s+d.seconds,0))
const week=computed(()=>{const d=new Date();d.setDate(d.getDate()-6);const first=localDay(d.getTime());return Object.entries(daily.value).filter(([day])=>day>=first).reduce((s,[,d])=>s+d.seconds,0)})
const books=computed(()=>{const all=new Map<string,{title:string;seconds:number}>();for(const day of Object.values(daily.value))for(const book of day.books){const row=all.get(book.key)??{title:book.title,seconds:0};row.seconds+=book.seconds;all.set(book.key,row)}return [...all].map(([key,b])=>({key,...b})).sort((a,b)=>b.seconds-a.seconds)})
let stop:()=>void=()=>{};let timer:ReturnType<typeof setInterval>
onMounted(()=>{void reload();stop=listeningLog.onChange(()=>void reload());timer=setInterval(reload,60000)})
onBeforeUnmount(()=>{stop();clearInterval(timer)})
</script>
<template><section class="listening-stats" data-listening-stats>
 <p class="note">{{t('stats.listeningNote')}}</p>
 <div class="totals"><article v-for="item in [{label:'stats.listeningToday',seconds:today},{label:'stats.listeningWeek',seconds:week},{label:'stats.listeningTotal',seconds:total}]" :key="item.label" class="card"><span>{{t(item.label)}}</span><strong>{{formatReadingTime(item.seconds)}}</strong></article></div>
 <p v-if="error" role="alert">{{t('common.loadFailed')}} <button class="btn" @click="reload">{{t('common.retry')}}</button></p>
 <p v-else-if="!books.length" class="card empty">{{t('stats.listeningEmpty')}}</p>
 <ul v-else class="card"><li v-for="book in books" :key="book.key"><span>{{book.title}}</span><strong>{{formatReadingTime(book.seconds)}}</strong></li></ul>
</section></template>
<style scoped>.listening-stats{display:grid;gap:20px}.note{color:var(--text-2);font-size:13px}.totals{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}.totals article{padding:24px;display:grid;gap:12px}.totals span{color:var(--text-2);font-size:13px}.totals strong{font-size:24px}ul{list-style:none;margin:0;padding:8px 20px}li{display:flex;justify-content:space-between;gap:20px;padding:18px 0;border-bottom:1px solid var(--border)}li:last-child{border:0}.empty{padding:32px;text-align:center}@media(max-width:600px){.totals{gap:8px}.totals article{padding:16px 10px}.totals strong{font-size:16px}}</style>
