import { notarize } from '@electron/notarize'
import { join } from 'node:path'

export default async function notarizeMac(context) {
  if (context.electronPlatformName !== 'darwin') return
  const signedRelease = process.env.AIVOYA_RELEASE_LABEL === 'SIGNED'
  const appleId = process.env.APPLE_ID
  const appleIdPassword = process.env.APPLE_APP_SPECIFIC_PASSWORD
  const teamId = process.env.APPLE_TEAM_ID
  if (!appleId || !appleIdPassword || !teamId) {
    if (signedRelease) throw new Error('MAC_NOTARIZATION_CREDENTIALS_REQUIRED')
    return
  }
  await notarize({
    appPath: join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`),
    appleId,
    appleIdPassword,
    teamId,
  })
}
