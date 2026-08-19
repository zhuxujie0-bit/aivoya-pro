// Import from the product subpath (not the barrel) so the browser bundle does not
// drag in server-only contracts modules (agent-runtime → node:crypto).
import { createProductRequestSchema, productPageSchema, productViewSchema } from "@aivoya/contracts/products"
import type { ProductView } from "@aivoya/contracts/products"
import type { z } from "zod"

export type ProductPage = z.output<typeof productPageSchema>
export type { ProductView }

export interface ProductsClientOptions {
  readonly fetchImpl?: typeof fetch
}

export class ProductsApiError extends Error {
  readonly status: number
  readonly body: unknown

  constructor(status: number, body: unknown) {
    super(`Products API request failed with HTTP ${status}`)
    this.name = "ProductsApiError"
    this.status = status
    this.body = body
  }
}

/** List the current tenant's products (real DB data behind session/tenant guards). */
export async function listProducts(options: ProductsClientOptions = {}): Promise<ProductPage> {
  return request<ProductPage>("/api/v1/products", { method: "GET" }, productPageSchema.parse, options)
}

/** Create a real product record. Requires the `product.manage` permission. */
export async function createProduct(
  input: { name: string; description?: string },
  options: ProductsClientOptions = {},
): Promise<ProductView> {
  const body = createProductRequestSchema.parse(input)
  return request<ProductView>("/api/v1/products", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": crypto.randomUUID(),
    },
    body: JSON.stringify(body),
  }, productViewSchema.parse, options)
}

async function request<T>(
  path: string,
  init: RequestInit,
  parse: (value: unknown) => T,
  options: ProductsClientOptions,
): Promise<T> {
  const response = await (options.fetchImpl ?? fetch)(`${apiBaseUrl()}${path}`, {
    ...init,
    credentials: "include",
  })
  const body = await response.json().catch(() => undefined)
  if (!response.ok) throw new ProductsApiError(response.status, body)
  return parse(body)
}

function apiBaseUrl(): string {
  return (import.meta.env.VITE_API_BASE_URL ?? "").trim().replace(/\/+$/, "")
}
