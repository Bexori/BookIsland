import type { InjectionKey, Ref } from 'vue'

export const READER_VISIBLE: InjectionKey<Readonly<Ref<boolean>>> = Symbol('reader-visible')
