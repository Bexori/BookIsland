export const LOCAL_TTS_PACKAGE_URL = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-multi-lang-v1_1.tar.bz2'

export async function installLocalPackage(file: File, report: (written: number) => void): Promise<void> {
  const { invoke } = await import('@tauri-apps/api/core')
  const { appDataDir, join } = await import('@tauri-apps/api/path')
  const { mkdir, remove, writeFile } = await import('@tauri-apps/plugin-fs')
  const state = await invoke<{ total: number; running: boolean }>('local_tts_download_state')
  if (state.running) throw new Error('LOCAL_TTS_BUSY')
  if (file.size !== state.total) throw new Error('LOCAL_TTS_INVALID_PACKAGE')

  const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')
  const folder = await join(await appDataDir(), 'tts-models')
  const staged = await join(folder, `kokoro-import-${id}.part`)
  await mkdir(folder, { recursive: true })
  try {
    // Keep each Android IPC payload bounded, as for imported fonts.
    const chunkBytes = 256 * 1024
    for (let offset = 0; offset < file.size; offset += chunkBytes) {
      const end = Math.min(file.size, offset + chunkBytes)
      const bytes = new Uint8Array(await file.slice(offset, end).arrayBuffer())
      await writeFile(staged, bytes, { append: offset > 0 })
      report(end)
    }
    await invoke('local_tts_install', { id })
  } finally {
    await remove(staged).catch(() => {})
  }
}
