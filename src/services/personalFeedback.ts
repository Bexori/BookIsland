export const ISSUE_URL = 'https://github.com/Bexori/BookIsland/issues/new'
/** Text stays on the clipboard until the user pastes and submits it on GitHub. */
export function prepareIssue(draft: { kind: string; text: string }, env: { version: string; platform: string }): string {
  return ['Type: ' + draft.kind, 'Version: ' + env.version, 'Platform: ' + env.platform, '', draft.text.trim()].join('\n')
}
