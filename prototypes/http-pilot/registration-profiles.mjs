// Operator selection only. Add a profile only after verifying its exact callback.
export function verifiedCallback(profile) {
  if (profile === 'muse') return 'https://agent.meta.ai/api/hatch/oauth/callback'
  throw Error('Unknown registration profile')
}
