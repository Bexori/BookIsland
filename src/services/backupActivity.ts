import { reactive } from 'vue'
export const backupActivity = reactive({kind:'' as ''|'local'|'cloud'})
let owner:symbol|undefined
export function acquireBackupActivity(kind:'local'|'cloud'): (()=>void)|null {
  if(owner)return null
  const token=Symbol(kind);owner=token;backupActivity.kind=kind
  return ()=>{if(owner===token){owner=undefined;backupActivity.kind=''}}
}
