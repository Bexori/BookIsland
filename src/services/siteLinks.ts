/** Project documentation lives in this fork; inherited manuals are labelled in the UI. */
export const SITE_URL = 'https://github.com/Bexori/BookIsland'
export const SITE_MANUAL_URL = SITE_URL + '/blob/main/docs/manual/README.md'
export const SITE_DOWNLOAD_SECTION = SITE_URL + '/releases'
export const SITE_PRIVACY_URL = SITE_URL + '/blob/main/docs/bookisland-privacy.md'
export function siteUrlForRepoPath(repoPath: string): string {
  const [path, hash] = repoPath.replace(/^\/+/, '').split('#')
  if (path.includes('..') || path.includes(':') || path.includes('\\')) throw new Error('Invalid document path')
  if (path === 'docs/privacy.md') return SITE_PRIVACY_URL + (hash ? '#' + hash : '')
  return SITE_URL + '/blob/main/' + path + (hash ? '#' + hash : '')
}
