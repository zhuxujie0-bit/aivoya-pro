import { describe, expect, it } from "vitest"

import { parseCsvRecords } from "./rfc4180"

describe("parseCsvRecords", () => {
  it("parses BOM, CRLF, quoted commas, escaped quotes, and quoted newlines", () => {
    const records = parseCsvRecords([
      "\uFEFFcompany,contact,notes",
      '"Acme, Inc.","Morgan ""Mo"" Chen","Line one',
      'Line two"',
      "Northwind,Jan Becker,Plain",
    ].join("\r\n"))

    expect(records).toEqual([
      { row: 1, values: ["company", "contact", "notes"] },
      { row: 2, values: ["Acme, Inc.", 'Morgan "Mo" Chen', "Line one\r\nLine two"] },
      { row: 4, values: ["Northwind", "Jan Becker", "Plain"] },
    ])
  })
})
