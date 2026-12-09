<script setup lang="ts">
import { provide, ref, type VNode } from 'vue'
import { READER_VISIBLE } from '../services/readerVisibility'
defineProps<{ component?: VNode; path: string; bookId: string }>()
provide(READER_VISIBLE, ref(true))
</script>

<template>
  <component :is="component" :key="bookId || path" />
</template>
