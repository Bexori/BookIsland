<script setup lang="ts">
import { computed, ref } from 'vue'
import AppModal from './AppModal.vue'
import { t } from '../i18n'
import type { MigrationOptions, MigrationPreview, MigrationResult } from '../services/backup'
import type { ProgressPolicy } from '../services/migrationData'
const props=defineProps<{preview?: MigrationPreview;result?: MigrationResult}>()
const emit=defineEmits<{close:[];confirm:[options:MigrationOptions]}>()
const policy=ref<ProgressPolicy>('keep-local'),applySettings=ref(true)
const hasIssues=computed(()=>!!props.result && (!!props.result.failedBooks.length || !!props.result.warnings.length))
const policies: Array<{value:ProgressPolicy;label:string}>=[{value:'keep-local',label:t('migration.keepLocal')},{value:'use-backup',label:t('migration.useBackup')},{value:'newest',label:t('migration.newest')}]
</script>
<template>
  <AppModal :title="preview ? t('migration.previewTitle') : hasIssues ? t('migration.partialTitle') : t('migration.doneTitle')" @close="emit('close')">
    <div class="migration-dialog" data-migration-dialog>
      <template v-if="preview">
        <p>{{ t('migration.previewHint') }}</p>
        <dl class="migration-counts">
          <dt>{{ t('migration.books') }}</dt><dd>{{ preview.books }}</dd>
          <dt>{{ t('migration.newBooks') }}</dt><dd>{{ preview.newBooks }}</dd>
          <dt>{{ t('migration.duplicates') }}</dt><dd>{{ preview.duplicates }}</dd>
          <dt>{{ t('migration.annotations') }}</dt><dd>{{ preview.annotations }}</dd>
          <dt>{{ t('migration.booklists') }}</dt><dd>{{ preview.booklists }}</dd>
          <dt>{{ t('migration.readingLog') }}</dt><dd>{{ preview.readingLogs }}</dd>
          <template v-if="preview.listeningLogs"><dt>{{ t('migration.listeningLog') }}</dt><dd>{{ preview.listeningLogs }}</dd></template>
          <dt>{{ t('migration.listening') }}</dt><dd>{{ preview.listening }}</dd>
          <dt>{{ t('migration.sources') }}</dt><dd>{{ preview.sources }}</dd>
        </dl>
        <template v-if="preview.duplicates">
          <label class="migration-choice">{{ t('migration.progressPolicy') }}
            <select v-model="policy" data-migration-policy><option v-for="item in policies" :key="item.value" :value="item.value">{{ item.label }}</option></select>
          </label>
          <p class="migration-note">{{ t('migration.mergeHint') }}</p>
          <details v-if="preview.conflicts.length"><summary>{{ t('migration.conflicts',{n:preview.conflicts.length}) }}</summary><ul><li v-for="(item,i) in preview.conflicts" :key="i">{{ item.title }} · {{ item.reading ? t('migration.readingPosition') : '' }} {{ item.listening ? t('migration.listening') : '' }}</li></ul></details>
        </template>
        <label v-if="preview.settings" class="migration-check"><input v-model="applySettings" type="checkbox" data-migration-settings />{{ t('migration.applySettings',{n:preview.settings}) }}</label>
        <p class="migration-note">{{ t('migration.excluded') }}</p>
        <details v-if="preview.omittedTitles.length" open><summary>{{ t('migration.omitted',{n:preview.omittedTitles.length}) }}</summary><ul><li v-for="(title,i) in preview.omittedTitles" :key="i">{{ title }}</li></ul></details>
        <ul v-if="preview.warnings.length" class="migration-issues"><li v-for="warning in preview.warnings" :key="warning">{{ warning }}</li></ul>
        <div class="migration-actions"><button class="btn" @click="emit('close')">{{ t('common.cancel') }}</button><button class="btn btn-primary" data-migration-confirm @click="emit('confirm',{progressPolicy:policy,applySettings})">{{ t('migration.confirm') }}</button></div>
      </template>
      <template v-else-if="result">
        <p>{{ t('migration.resultSummary',{books:result.books,duplicates:result.duplicates,annotations:result.annotations}) }}</p>
        <p v-if="result.listeningLogs">{{ t('migration.listeningLogResult', {n: result.listeningLogs}) }}</p>
        <p>{{ t('migration.extraSummary',{lists:result.booklists,logs:result.readingLogs,sources:result.sources}) }}</p>
        <p>{{ t('migration.positionSummary',{reading:result.updatedProgress,listening:result.listening,settings:result.settings}) }}</p>
        <p v-if="result.restoredFiles">{{ t('migration.filesRestored',{n:result.restoredFiles}) }}</p>
        <p class="migration-note">{{ t('migration.retryHint') }}</p>
        <ul v-if="result.failedBooks.length" class="migration-issues"><li v-for="(item,i) in result.failedBooks" :key="i">{{ item.title }}：{{ item.reason }}</li></ul>
        <ul v-if="result.warnings.length" class="migration-issues"><li v-for="warning in result.warnings" :key="warning">{{ warning }}</li></ul>
        <div class="migration-actions"><button class="btn btn-primary" data-migration-close @click="emit('close')">{{ t('migration.close') }}</button></div>
      </template>
    </div>
  </AppModal>
</template>
<style scoped>
.migration-dialog { display:grid; gap:14px; line-height:1.65; min-width:0; }
.migration-dialog p { margin:0; }
.migration-counts { display:grid; grid-template-columns:1fr auto; gap:6px 24px; margin:0; padding:14px; border:1px solid var(--border); border-radius:var(--radius); }
.migration-counts dt { color:var(--text-2); }.migration-counts dd { margin:0;font-variant-numeric:tabular-nums; }
.migration-choice { display:grid;gap:6px; }.migration-choice select { width:100%;min-height:42px;padding:8px;border:1px solid var(--border);border-radius:var(--radius);background:var(--surface);color:var(--text); }
.migration-check { display:flex;align-items:center;gap:8px;min-height:40px; }.migration-note { color:var(--text-3);font-size:13px; }
.migration-dialog ul { padding-left:20px;margin:8px 0;overflow-wrap:anywhere;max-height:180px;overflow:auto; }.migration-issues { color:var(--danger); }
.migration-actions { display:flex;justify-content:flex-end;gap:10px;flex-wrap:wrap;margin-top:6px; }.migration-actions .btn { min-height:42px; }
</style>
