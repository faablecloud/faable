import { resolve_app_id } from '@faable/cli-kit'
import { FaableApi } from '../../api/FaableApi'

export { find_app_id, resolve_app_id, resolve_app_ref } from '@faable/cli-kit'

// The app of a command that names one deployment (`inspect`, `logs --build
// -d`, `redeploy`, `cancel`): a deployment id is globally unique and says
// whose it is, so without --app the app is the deployment's own — not the
// linked one, and no app_required. With --app the usual resolution applies,
// and the caller still checks the two agree. Measured in §555 F0: agents
// passed a deployment id and paid an extra round trip to learn --app.
export const resolve_app_for_deployment = async (
  app_ref: string | undefined,
  deployment_id: string | undefined,
  linked: string | undefined,
  api: FaableApi
): Promise<string> => {
  if (deployment_id && !app_ref) {
    const deployment = await api.getDeployment(deployment_id)
    if (deployment?.app_id) return deployment.app_id
  }
  return resolve_app_id(app_ref, linked, api)
}
