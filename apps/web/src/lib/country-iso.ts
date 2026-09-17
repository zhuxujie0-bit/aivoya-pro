/**
 * 国家名 → ISO-3166 alpha-2 的唯一权威转换。
 *
 * 此前客户库与买家情报各自写了 `country.slice(0, 2).toUpperCase()`，只给 United States 开了特例。
 * 对英文名恰好以 ISO 代码开头的国家（Italy→IT、Czechia→CZ）碰巧正确，其余一律出错：
 *   Poland→PO、Germany→GE（GE 是格鲁吉亚）、Spain→SP（不存在）、Sweden→SW（不存在）
 * 本地库里原先只有澳大利亚和加拿大，AU/CA 正好蒙对，所以这个错一直没露头；
 * 一批欧洲线索进来就同时显示出四个错代码。
 *
 * 认不出来时返回 "--"，绝不猜：国家角标写错比不写更糟——它把我们不知道的事说成了知道，
 * 而且错值会一路带到点阵地图上，把德国的客户标到格鲁吉亚。
 */
export const COUNTRY_ISO_BY_NAME: Record<string, string> = {
  // North America
  "united states": "US", "united states of america": "US", "usa": "US", "us": "US", "u.s.": "US", "u.s.a.": "US", "america": "US", "美国": "US",
  "canada": "CA", "加拿大": "CA",
  "mexico": "MX", "墨西哥": "MX",
  // Greater China / East Asia
  "china": "CN", "people's republic of china": "CN", "prc": "CN", "mainland china": "CN", "中国": "CN", "中国大陆": "CN",
  "hong kong": "HK", "香港": "HK",
  "taiwan": "TW", "台湾": "TW", "chinese taipei": "TW",
  "japan": "JP", "日本": "JP",
  "south korea": "KR", "korea": "KR", "republic of korea": "KR", "韩国": "KR",
  // Europe
  "germany": "DE", "deutschland": "DE", "德国": "DE",
  "united kingdom": "GB", "uk": "GB", "u.k.": "GB", "great britain": "GB", "britain": "GB", "england": "GB", "英国": "GB",
  "france": "FR", "法国": "FR",
  "italy": "IT", "意大利": "IT",
  "spain": "ES", "西班牙": "ES",
  "netherlands": "NL", "the netherlands": "NL", "holland": "NL", "荷兰": "NL",
  "poland": "PL", "波兰": "PL",
  "belgium": "BE", "比利时": "BE",
  "switzerland": "CH", "瑞士": "CH",
  "sweden": "SE", "瑞典": "SE",
  "austria": "AT", "奥地利": "AT",
  "czech republic": "CZ", "czechia": "CZ", "捷克": "CZ",
  "portugal": "PT", "葡萄牙": "PT",
  "greece": "GR", "希腊": "GR",
  "russia": "RU", "russian federation": "RU", "俄罗斯": "RU",
  "turkey": "TR", "türkiye": "TR", "turkiye": "TR", "土耳其": "TR",
  // Middle East / Africa
  "united arab emirates": "AE", "uae": "AE", "u.a.e.": "AE", "阿联酋": "AE",
  "saudi arabia": "SA", "沙特": "SA", "沙特阿拉伯": "SA",
  "egypt": "EG", "埃及": "EG",
  "south africa": "ZA", "南非": "ZA",
  "nigeria": "NG", "尼日利亚": "NG",
  // South / Southeast Asia
  "india": "IN", "印度": "IN",
  "pakistan": "PK", "巴基斯坦": "PK",
  "bangladesh": "BD", "孟加拉": "BD", "孟加拉国": "BD",
  "vietnam": "VN", "viet nam": "VN", "越南": "VN",
  "thailand": "TH", "泰国": "TH",
  "indonesia": "ID", "印度尼西亚": "ID", "印尼": "ID",
  "malaysia": "MY", "马来西亚": "MY",
  "singapore": "SG", "新加坡": "SG",
  "philippines": "PH", "the philippines": "PH", "菲律宾": "PH",
  // Oceania
  "australia": "AU", "澳大利亚": "AU", "澳洲": "AU",
  "new zealand": "NZ", "新西兰": "NZ",
  // South America
  "brazil": "BR", "brasil": "BR", "巴西": "BR",
  "argentina": "AR", "阿根廷": "AR",
  "chile": "CL", "智利": "CL",
  "colombia": "CO", "哥伦比亚": "CO",
}


/** 国家名或 ISO 代码 → ISO-3166 alpha-2；认不出返回 "--"。 */
export function countryIso(value: string | null | undefined): string {
  const normalized = (value ?? "").trim().toLowerCase()
  if (!normalized) return "--"
  const mapped = COUNTRY_ISO_BY_NAME[normalized]
  if (mapped) return mapped
  // 输入本身已是 2 位 ISO 代码（如 "de"、"gb"）
  if (/^[a-z]{2}$/.test(normalized)) return normalized.toUpperCase()
  return "--"
}
