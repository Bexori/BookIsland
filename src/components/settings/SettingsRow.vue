<script setup lang="ts">
import SettingsHelp from './SettingsHelp.vue'
defineProps<{title:string;help?:string;description?:string}>()
</script>
<template><div class="standard-setting-row"><div class="standard-setting-label"><span>{{ title }}</span><SettingsHelp v-if="help" :text="help" :label="title" /><p v-if="description">{{ description }}</p></div><div class="standard-setting-control"><slot /></div></div></template>
<style scoped>
.standard-setting-row{display:grid;grid-template-columns:minmax(160px,1fr) auto;align-items:center;gap:16px;padding:20px 0;border-bottom:1px solid var(--border)}.standard-setting-label{font-size:14px;font-weight:500;min-width:0}.standard-setting-label p{margin:6px 0 0;font-size:13px;font-weight:400;line-height:1.6;color:var(--text-3)}.standard-setting-control{display:flex;align-items:center;justify-content:flex-end;gap:8px;min-width:0}.standard-setting-control :deep(select){width:180px;min-height:36px}.standard-setting-control :deep(.btn){width:auto;min-width:96px;min-height:36px}@media(max-width:900px){.standard-setting-row{grid-template-columns:1fr}.standard-setting-control{justify-content:flex-start;flex-wrap:wrap}.standard-setting-control :deep(select){flex:1;min-width:120px}}
</style>
