<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import AppModal from './AppModal.vue'
import { getStorage, type BookMeta } from '../storage'
import { useLibrary } from '../stores/library'
import { t } from '../i18n'
import { askConfirm } from '../services/confirm'
const props = defineProps<{ book: BookMeta; desktop?: boolean }>()
const emit = defineEmits<{ close: [] }>()
const library = useLibrary()
const title = ref(props.book.title), author = ref(props.book.author)
const status = ref(props.book.readingStatus ?? 'auto')
const cover = ref<Blob>(), preview = ref(''), error = ref(''), busy = ref(false), choosing = ref(false)
let previewUrl = ''
async function selectCover(event: Event) {
  const input = event.target as HTMLInputElement, file = input.files?.[0]
  input.value = ''
  if (!file) return
  error.value = ''
  if (!file.type.startsWith('image/') || file.size > 10 * 1024 * 1024) { error.value = t('library.editInvalid'); return }
  const url = URL.createObjectURL(file)
  choosing.value = true
  try {
    const image = new Image(); image.src = url; await image.decode()
    if (!image.naturalWidth || image.naturalWidth > 8192 || image.naturalHeight > 8192) throw Error('size')
    const canvas = document.createElement('canvas'), scale = Math.min(1, 1200 / Math.max(image.naturalWidth, image.naturalHeight))
    canvas.width = Math.round(image.naturalWidth * scale); canvas.height = Math.round(image.naturalHeight * scale)
    canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
    if (!blob) throw Error('decode')
    if (previewUrl) URL.revokeObjectURL(previewUrl)
    cover.value = blob; previewUrl = URL.createObjectURL(blob); preview.value = previewUrl
  } catch { error.value = t('library.editInvalid') } finally { choosing.value = false; URL.revokeObjectURL(url) }
}
async function close() {
  if (busy.value || choosing.value) return
  if ((title.value !== props.book.title || author.value !== props.book.author || status.value !== (props.book.readingStatus ?? 'auto') || cover.value) && !await askConfirm(t('library.editDiscard'))) return
  emit('close')
}
async function save() {
  if (busy.value || choosing.value) return
  if (!title.value.trim()) { error.value = t('library.editInvalid'); return }
  busy.value = true; error.value = ''
  try {
    const storage = await getStorage()
    if (!await storage.getBook(props.book.id)) throw Error('missing book')
    if (cover.value) {
      if (!storage.setCover) throw Error('cover unavailable')
      await storage.setCover(props.book.id, cover.value)
      const old = library.coverUrls[props.book.id]
      delete library.coverUrls[props.book.id]
      if (old?.startsWith('blob:')) URL.revokeObjectURL(old)
    }
    await storage.updateBook(props.book.id, { title: title.value.trim(), author: author.value.trim(), readingStatus: status.value })
    await library.refresh(); emit('close')
  } catch { error.value = t('library.editSaveFailed') } finally { busy.value = false }
}
onBeforeUnmount(() => { if (previewUrl) URL.revokeObjectURL(previewUrl) })
</script>
<template>
  <AppModal :title="t('library.editBook')" :desktop="desktop" @close="close">
    <form class="book-edit" @submit.prevent="save">
      <label>{{ t('library.bookTitle') }}<input v-model="title" class="input" required maxlength="300" :disabled="busy" /></label>
      <label>{{ t('library.bookAuthor') }}<input v-model="author" class="input" maxlength="300" :disabled="busy" /></label>
      <label>{{ t('library.readingStatus') }}<select v-model="status" :aria-label="t('library.readingStatus')" class="input" :disabled="busy">
        <option value="auto">{{ t('library.statusAuto') }}</option>
        <option v-for="state in (['unread','reading','finished'] as const)" :key="state" :value="state">{{ t('v2.shelf.' + state) }}</option>
      </select></label>
      <div class="cover-editor"><img v-if="preview || library.coverUrls[book.id]" :src="preview || library.coverUrls[book.id]" alt="" />
        <label class="btn">{{ t('library.chooseCover') }}<input type="file" accept="image/png,image/jpeg,image/webp" :disabled="busy || choosing" @change="selectCover" /></label>
      </div>
      <p v-if="error" role="alert">{{ error }}</p>
      <footer><button type="button" class="btn" :disabled="busy || choosing" @click="close">{{ t('common.cancel') }}</button><button class="btn btn-primary" :disabled="busy || choosing">{{ t('common.save') }}</button></footer>
    </form>
  </AppModal>
</template>
<style scoped>
.book-edit { display:grid; gap:20px; padding:4px 0; }
.book-edit label { display:grid; gap:8px; font-size:14px; }
.book-edit input,.book-edit select { width:100%; box-sizing:border-box; }
.cover-editor { display:flex; align-items:center; gap:20px; }
.cover-editor img { width:76px; height:108px; object-fit:cover; border-radius:6px; }
.cover-editor label { cursor:pointer; }.cover-editor input { max-width:230px; }
.book-edit footer { display:flex; justify-content:flex-end; gap:10px; }
.book-edit [role=alert] { color:var(--danger, #b42318); }
</style>
