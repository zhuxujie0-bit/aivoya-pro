import { PortError, type PortBackend, type PortId } from './port-contract.js'

/**
 * The single method this package needs from the Foundation's `PortableReadPorts`.
 *
 * Declaring the narrow shape here rather than importing `PortableReadPorts` keeps
 * `@aivoya/agent-ports` free of a dependency on `@aivoya/agent-portable-runtime`, so the two can be
 * frozen and reviewed independently. Structural typing means a real `PortableReadPorts` satisfies
 * it without any adapter.
 */
export interface ProviderFixtureReader {
  readProviderFixture(fixtureId: string): Promise<Record<string, unknown>>
}

/**
 * Serves recorded provider responses out of a portable case.
 *
 * The fixture id **is** the request fingerprint. That is the whole point: a portable case declares
 * `providerFixtures[].id` as the fingerprint of the request the Agent is expected to build, so a
 * skill that never builds a request — or builds the wrong one — resolves nothing and fails closed.
 * Keying on a hand-picked fixture id instead would let a binder read the answer straight out of the
 * case without doing any work.
 *
 * `portableIdentifierSchema` in the Foundation already accepts a 64-character hex string, so this
 * needs no change to the shared case contract.
 */
export function createPortableCaseBackend(reader: ProviderFixtureReader): PortBackend {
  return {
    providerKey: 'portable-case',
    fetch: async (requestFingerprint: string, portId: PortId) => {
      try {
        return await reader.readProviderFixture(requestFingerprint)
      } catch {
        // The reader's message can carry a path, a DSN, or a raw provider body. None of that may
        // reach the Agent, so the cause is deliberately dropped rather than wrapped.
        throw new PortError('PORT_FIXTURE_NOT_FOUND', false, portId)
      }
    },
  }
}
