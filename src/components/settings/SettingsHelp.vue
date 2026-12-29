<script setup lang="ts">
import { ref, useId, watch, onBeforeUnmount, nextTick } from 'vue'
import { t } from '../../i18n'
const props=defineProps<{text:string;label?:string}>()
const id=useId(),button=ref<HTMLButtonElement>(),tooltip=ref<HTMLElement>(),opened=ref(false),pinned=ref(false),position=ref({left:'0px',top:'0px'})
function place(){const r=button.value?.getBoundingClientRect();if(!r)return;position.value={left:Math.max(12,Math.min(innerWidth-332,r.left-12))+'px',top:(r.bottom+(tooltip.value?.offsetHeight??140)+8>innerHeight?Math.max(12,r.top-(tooltip.value?.offsetHeight??140)-8):r.bottom+8)+'px'}}
function leave(){if(!pinned.value&&document.activeElement!==button.value)opened.value=false}
function hide(){opened.value=false;pinned.value=false}
function clickAway(e:Event){if(!button.value?.contains(e.target as Node))hide()}
function escape(e:KeyboardEvent){if(e.key==='Escape'){e.preventDefault();e.stopPropagation();hide()}}
watch(opened,async on=>{if(on){await nextTick();place();window.addEventListener('resize',place);window.addEventListener('scroll',place,true);document.addEventListener('pointerdown',clickAway,true);document.addEventListener('keydown',escape,true)}else cleanup()})
function cleanup(){window.removeEventListener('resize',place);window.removeEventListener('scroll',place,true);document.removeEventListener('pointerdown',clickAway,true);document.removeEventListener('keydown',escape,true)}
onBeforeUnmount(cleanup)
</script>
<template>
<span class="settings-help"><button ref="button" type="button" :aria-label="props.label||t('settings.help')" :aria-describedby="opened?id:undefined" :aria-expanded="opened" @click.stop.prevent="pinned=!pinned;opened=pinned" @mouseenter="opened=true" @mouseleave="leave" @focus="opened=true" @blur="hide" @keydown.esc.stop="hide"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg></button><Teleport to="body"><div v-if="opened" ref="tooltip" :id="id" role="tooltip" class="settings-tooltip" :style="position">{{ text }}</div></Teleport></span>
</template>
<style scoped>
.settings-help{display:inline-flex;vertical-align:middle;margin-left:6px}.settings-help button{display:grid;place-items:center;width:24px;height:24px;border:0;background:transparent;color:var(--text-3);border-radius:4px;cursor:help;padding:0}.settings-help button:hover,.settings-help button:focus-visible{color:var(--brand);background:var(--surface-2);outline:2px solid transparent}.settings-help button:focus-visible{outline-color:var(--brand)}.settings-tooltip{position:fixed;z-index:1600;width:320px;max-width:calc(100vw - 24px);padding:12px 14px;border:1px solid var(--border);border-radius:8px;background:var(--card);color:var(--text-2);box-shadow:var(--shadow-lg);font-size:13px;line-height:1.6;white-space:normal;overflow-wrap:anywhere;pointer-events:none}
</style>
