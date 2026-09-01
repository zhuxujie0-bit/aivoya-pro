import { describe, expect, it } from "vitest"

import {
  normalizeCompleteImportYetiProfile,
  sanitizeImportYetiProfileData,
} from "./importyeti-company-profile"

describe("ImportYeti complete company profiles", () => {
  it("preserves complete safe company data while removing recursive provider operational fields", () => {
    const raw = {
      title: "Yokohama Off Highway Tires America",
      also_known_names: ["Yokohama OHT"],
      address: "Charlotte, NC, US",
      website: "yokohama-oht.com",
      phone_number: "+1 555 0100",
      other_websites: [{ website: "yokohama-oht.example", frequency: 0, enabled: false }],
      other_addresses: [{ city: "Charlotte", verified: false }],
      total_shipments: 69664,
      date_range: { start_date: "04/01/2015", end_date: "15/08/2026" },
      avg_teu_per_month: { "12m": 3366, "12_24m": 3544 },
      hs_codes: [{
        hs_code: "40",
        shipments: 10,
        shipments_12m: 0,
        weight: 1234,
        teu: 9,
        description: "Rubber",
        children: [{ hs_code: "4011", shipments: 8, is_active: false }],
      }],
      suppliers_table: Array.from({ length: 8 }, (_, index) => ({
        supplier_name: `Supplier ${index + 1}`,
        shipments_12m: index,
        is_new_supplier: index === 0,
      })),
      carriers_per_country: { China: [{ carrier: "Carrier A", shipments: 12 }] },
      countries: { China: { shipments: 12 } },
      future_provider_fact: { score: 0, enabled: false },
      apiKey: "must-not-survive",
      nested: {
        authorization: "must-not-survive",
        ordinary_email: "buyer@example.com",
        response_error: "must-not-survive",
        available_balance: 99,
      },
    }

    const profileData = sanitizeImportYetiProfileData(raw)

    expect(profileData).not.toBeNull()
    const detail = normalizeCompleteImportYetiProfile({
      slug: "yokohama-off-highway-tires-america",
      profileData: profileData!,
      now: "2026-09-01T00:00:00.000Z",
    })

    expect(detail.profile.identity).toEqual({
      title: "Yokohama Off Highway Tires America",
      aliases: ["Yokohama OHT"],
    })
    expect(detail.profile.contacts).toMatchObject({
      address: "Charlotte, NC, US",
      website: "yokohama-oht.com",
      phoneNumber: "+1 555 0100",
      otherWebsites: [{ website: "yokohama-oht.example", frequency: 0, additionalFields: { enabled: false } }],
      otherAddresses: [{ city: "Charlotte", verified: false }],
    })
    expect(detail.profile.shipmentSummary).toMatchObject({
      totalShipments: 69664,
      monthlyTeuRecent: 3366,
      monthlyTeuPrior: 3544,
      firstShipmentDate: "2015-01-04",
      lastShipmentDate: "2026-08-15",
    })
    expect(detail.profile.hsCodes).toHaveLength(1)
    expect(detail.profile.hsCodes[0]).toMatchObject({
      hsCode: "40",
      shipments: 10,
      shipments12m: 0,
      weight: 1234,
      teu: 9,
      description: "Rubber",
    })
    expect(detail.profile.hsCodes[0].children).toEqual([
      expect.objectContaining({ hsCode: "4011", shipments: 8, isActive: false }),
    ])
    expect(detail.profile.suppliers).toHaveLength(8)
    expect(detail.profile.suppliers.map((supplier) => supplier.name)).toEqual([
      "Supplier 1", "Supplier 2", "Supplier 3", "Supplier 4",
      "Supplier 5", "Supplier 6", "Supplier 7", "Supplier 8",
    ])
    expect(detail.suppliers?.map((supplier) => supplier.name)).toEqual([
      "Supplier 1", "Supplier 2", "Supplier 3", "Supplier 4",
      "Supplier 5", "Supplier 6", "Supplier 7", "Supplier 8",
    ])
    expect(detail.profile.suppliers[0]).toMatchObject({ shipments12m: 0, isNew: true })
    expect(detail.profile.logistics).toEqual({
      carriers_per_country: { China: [{ carrier: "Carrier A", shipments: 12 }] },
      countries: { China: { shipments: 12 } },
    })
    expect(detail.profile.additionalFields).toEqual({
      future_provider_fact: { score: 0, enabled: false },
      nested: { ordinary_email: "buyer@example.com" },
    })
    expect(detail.profile.additionalFields).not.toHaveProperty("title")
    expect(detail.profile.additionalFields).not.toHaveProperty("suppliers_table")
    expect(JSON.stringify(detail)).not.toContain("must-not-survive")
  })

  it("keeps unknown siblings of recognized summary fields in the safe fallback", () => {
    const detail = normalizeCompleteImportYetiProfile({
      slug: "example-company",
      profileData: sanitizeImportYetiProfileData({
        date_range: { start_date: "01/01/2020", end_date: "01/02/2020", provider_observed: false },
        avg_teu_per_month: { "12m": 0, "12_24m": 0, experimental_series: 7 },
      })!,
      now: "2026-09-01T00:00:00.000Z",
    })

    expect(detail.profile.shipmentSummary).toMatchObject({
      firstShipmentDate: "2020-01-01",
      lastShipmentDate: "2020-02-01",
      monthlyTeuRecent: 0,
      monthlyTeuPrior: 0,
    })
    expect(detail.profile.additionalFields).toEqual({
      date_range: { provider_observed: false },
      avg_teu_per_month: { experimental_series: 7 },
    })
  })

  it("accepts numeric strings without rounding complete-profile precision or coercing arbitrary text", () => {
    const detail = normalizeCompleteImportYetiProfile({
      slug: "numeric-company",
      profileData: sanitizeImportYetiProfileData({
        total_shipments: "727",
        avg_teu_per_month: { "12m": 19.87, "12_24m": "38.54" },
        hs_codes: [{ hs_code: "40", shipments: "10.5", shipments_12m: "not disclosed", teu: "9.25" }],
        suppliers_table: [{ supplier_name: "Supplier A", shipments_12m: "8" }],
      })!,
      now: "2026-09-01T00:00:00.000Z",
    })

    expect(detail.profile.shipmentSummary).toMatchObject({
      totalShipments: 727,
      monthlyTeuRecent: 19.87,
      monthlyTeuPrior: 38.54,
    })
    expect(detail).toMatchObject({
      totalShipments: 727,
      monthlyTeuRecent: 20,
      monthlyTeuPrior: 39,
    })
    expect(detail.profile.hsCodes[0]).toMatchObject({
      shipments: 10.5,
      teu: 9.25,
      additionalFields: { shipments_12m: "not disclosed" },
    })
    expect(detail.profile.suppliers[0]).toMatchObject({ name: "Supplier A", shipments12m: 8 })
  })

  it("keeps malformed safe recognized values, row extras, and trading partners visible", () => {
    const detail = normalizeCompleteImportYetiProfile({
      slug: "fallback-company",
      profileData: sanitizeImportYetiProfileData({
        title: { formatted: "Fallback Company" },
        also_known_names: ["Typed Alias", 17, false],
        address: ["Unstructured address"],
        total_shipments: "not reported",
        date_range: "pending",
        other_websites: ["legacy.example", { website: 88, frequency: "5", website_fact: false }],
        other_addresses: ["unstructured address", { city: "Ningbo", verified: false }],
        hs_codes: [
          "raw-hs-row",
          {
            hs_code: "40",
            shipments: "unknown",
            hs_fact: false,
            children: [false, { hs_code: "4011", child_fact: 0 }],
          },
        ],
        suppliers_table: [
          false,
          { supplier_name: "Supplier A", shipments_12m: "unknown", supplier_fact: 0 },
        ],
        trading_partners: [{ partner_name: "Partner A", shipments: "12", partner_fact: false }],
        request_headers: { authorization: "must-not-survive" },
        availableCredits: 4,
        upstreamError: "must-not-survive",
      })!,
      now: "2026-09-01T00:00:00.000Z",
    })

    expect(detail.profile.identity).toEqual({ aliases: ["Typed Alias"] })
    expect(detail.profile.contacts).toMatchObject({
      otherWebsites: [{ frequency: 5, additionalFields: { website: 88, website_fact: false } }],
      otherAddresses: [{ city: "Ningbo", verified: false }],
    })
    expect(detail.profile.hsCodes[0]).toMatchObject({
      hsCode: "40",
      additionalFields: { shipments: "unknown", hs_fact: false, children: [false] },
      children: [{ hsCode: "4011", additionalFields: { child_fact: 0 } }],
    })
    expect(detail.profile.suppliers[0]).toMatchObject({
      name: "Supplier A",
      additionalFields: { shipments_12m: "unknown", supplier_fact: 0 },
    })
    expect(detail.profile.tradingPartners).toEqual([
      expect.objectContaining({ name: "Partner A", shipments: 12, additionalFields: { partner_fact: false } }),
    ])
    expect(detail.profile.additionalFields).toEqual({
      title: { formatted: "Fallback Company" },
      also_known_names: [17, false],
      address: ["Unstructured address"],
      total_shipments: "not reported",
      date_range: "pending",
      other_websites: ["legacy.example"],
      other_addresses: ["unstructured address"],
      hs_codes: ["raw-hs-row"],
      suppliers_table: [false],
    })
    expect(JSON.stringify(detail)).not.toContain("must-not-survive")
    expect(JSON.stringify(detail)).not.toContain("availableCredits")
  })
})
