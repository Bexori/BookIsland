/** Feedback is prepared locally; users confirm publication on GitHub. No account-server POST. */
import { t } from '../i18n'
import { diagnosticsEnv, exportDiagnostics } from './diagnostics'
import { copyLink } from './updater'
import { openExternal } from './externalLinks'
import { feedbackProblem, type FeedbackDraft } from './feedbackCore'
import { ISSUE_URL, prepareIssue } from './personalFeedback'
export class FeedbackError extends Error {}
export function defaultFeedbackContact(): string { return '' }
export async function sendFeedback(draft: FeedbackDraft): Promise<void> {
  const problem = feedbackProblem(draft)
  if (problem) throw new FeedbackError(t(problem))
  const env = await diagnosticsEnv()
  const text = prepareIssue(draft, env)
  if (!await copyLink(text)) throw new FeedbackError(t('feedback.copyFailed'))
  if (draft.includeLogs) await exportDiagnostics()
  await openExternal(ISSUE_URL)
}
