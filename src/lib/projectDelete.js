import { supabase } from './supabase.js'
import { tryDeleteDocument, showBlockedByLinks } from './deleteFlow.js'
import { setProjectStatus } from './projects.js'
import { rpcErrorText } from './rpcErrors.js'

/**
 * Trash button of a project: delete when document_links('PROJECT') is empty, else offer "ยกเลิกโครงการ".
 * Returns { deleted, cancelledAt } (cancelledAt = new updated_at when the project was cancelled instead).
 * DB errors (enforce_delete_policy's Thai message) propagate to the caller; a failed cancel is
 * marked `failedAction = 'cancel'` (see projectActionErrorText).
 * document_links('PROJECT') lists live documents of every project FK (NO ACTION and SET NULL), migration 158.
 */
export async function deleteProject(project, { client = supabase, fetchLinks, confirm, showBlocked = showBlockedByLinks } = {}) {
  let cancelInstead = false
  const { deleted } = await tryDeleteDocument({
    type: 'PROJECT',
    id: project.id,
    docNo: project.project_code || project.project_name,
    remove: async () => {
      const { data, error } = await client.from('projects').delete().eq('id', project.id).select('id')
      if (error) throw error
      // RLS hides rows it refuses: 0 rows deleted is a refusal, not a success
      if (!data?.length) throw new Error('ลบไม่ได้: ไม่มีสิทธิ์ลบโครงการนี้')
    },
    deps: {
      ...(fetchLinks && { fetchLinks }),
      ...(confirm && { confirm }),
      showBlocked: async (a) => {
        cancelInstead = await showBlocked(project.status === 'cancelled' ? a : { ...a, actionLabel: 'ยกเลิกโครงการ' })
      },
    },
  })
  let cancelledAt = null
  if (cancelInstead) {
    try {
      cancelledAt = await setProjectStatus(client, project.id, 'cancelled')
    } catch (err) {
      throw Object.assign(err instanceof Error ? err : new Error(err?.message ?? String(err)), { failedAction: 'cancel', code: err?.code })
    }
  }
  return { deleted, cancelledAt }
}

/** Toast text for a deleteProject failure: names the action that failed (delete or cancel). */
export const projectActionErrorText = (err) =>
  `${err?.failedAction === 'cancel' ? 'ยกเลิกโครงการไม่สำเร็จ' : 'ลบโครงการไม่สำเร็จ'}: ${rpcErrorText(err)}`
