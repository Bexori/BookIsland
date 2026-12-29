import { createReadingLog, createDexieReadingLogStore } from './readingLog.ts'
import { createDexieSyncStore } from './sync/baseline.ts'
// Separate database and sync field: historical reading records are never reclassified.
export const listeningLog = createReadingLog({
 store: createDexieReadingLogStore('bookisland-listening-stats'), sync: createDexieSyncStore(),
 listBooks: async () => { const {getStorage}=await import('../storage/index.ts'); return (await getStorage()).listBooks() },
})
