import { describe, expect, it } from 'vitest'
import { QuotaError } from '@aivoya/database'
import { ProductHttpError, rethrowProductError } from './products.errors.js'

describe('rethrowProductError', () => {
  it('maps a missing product.parse bucket to a stable not-entitled response', () => {
    let thrown: unknown
    try { rethrowProductError(new QuotaError('QUOTA_BUCKET_NOT_FOUND')) } catch (error) { thrown = error }
    expect(thrown).toBeInstanceOf(ProductHttpError)
    expect((thrown as ProductHttpError).getStatus()).toBe(409)
    expect((thrown as ProductHttpError).getResponse()).toEqual({ code: 'PRODUCT_PARSE_NOT_ENTITLED' })
  })

  it('does not misclassify an unknown quota failure', () => {
    const source = new QuotaError('QUOTA_OPERATION_CONFLICT')
    expect(() => rethrowProductError(source)).toThrow(source)
  })
})
