import {
  installPostgres16FixtureForTesting,
  type Postgres16FixtureDescriptor,
} from '@aivoya/database/testing'
import { inject } from 'vitest'

declare module 'vitest' {
  export interface ProvidedContext {
    aivoyaPostgres16Fixture: Postgres16FixtureDescriptor
  }
}

installPostgres16FixtureForTesting(inject('aivoyaPostgres16Fixture'))
