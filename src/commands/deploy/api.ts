import { FaableApi } from '../../api/FaableApi'
import { requireApi as requireSession } from '../../api/context'

// Deploy's api (FaableApi) on the session the core opened: the same client,
// credential and project. Every deploy command (and `link`) starts here.
export const requireApi = async (targetAppId?: string) => {
  const { api, appId } = await requireSession(targetAppId)
  return { api: FaableApi.from(api), appId }
}
