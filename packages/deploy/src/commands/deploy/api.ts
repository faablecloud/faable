import { requireApi as requireSession } from '@faable/cli-kit'
import { FaableApi } from '../../api/FaableApi'

// Deploy's api (FaableApi) on the session the core opened: the same client,
// credential and project. Every deploy command (and `link`) starts here.
export const requireApi = async (targetAppId?: string) => {
  const { api, appId } = await requireSession(targetAppId)
  return { api: FaableApi.from(api), appId }
}
