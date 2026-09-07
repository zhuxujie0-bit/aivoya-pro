export interface CsvRecord {
  row: number
  values: string[]
}

/** Parse RFC 4180 records while retaining the physical start row for validation feedback. */
export function parseCsvRecords(input: string): CsvRecord[] {
  const text = input.replace(/^\uFEFF/u, "")
  const records: CsvRecord[] = []
  let values: string[] = []
  let value = ""
  let quoted = false
  let row = 1
  let recordRow = 1

  const pushRecord = () => {
    values.push(value.trim())
    if (values.some((field) => field.length > 0)) records.push({ row: recordRow, values })
    values = []
    value = ""
  }

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (char === '"') {
      if (quoted && text[index + 1] === '"') {
        value += '"'
        index += 1
      } else {
        quoted = !quoted
      }
      continue
    }
    if (char === "," && !quoted) {
      values.push(value.trim())
      value = ""
      continue
    }
    if ((char === "\n" || char === "\r") && !quoted) {
      if (char === "\r" && text[index + 1] === "\n") index += 1
      pushRecord()
      row += 1
      recordRow = row
      continue
    }
    if (char === "\r" && text[index + 1] === "\n") {
      value += "\r\n"
      index += 1
      row += 1
      continue
    }
    if (char === "\n" || char === "\r") row += 1
    value += char
  }

  if (value.length > 0 || values.length > 0) pushRecord()
  return records
}
