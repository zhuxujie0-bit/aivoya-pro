// 同一家公司会以 australiametalstamping.com 和 au.australiametalstamping.com 两个域名
// 各占一条候选。去重需要比较“可注册域”，而不是整个 hostname。
//
// 不能简单地取末两段：harringtonindustries.com.au 会退化成 com.au，
// 把所有澳洲企业判成同一家。必须先识别多段公共后缀。
const multiLabelSuffixes = new Set([
  'com.au', 'net.au', 'org.au', 'edu.au', 'gov.au', 'asn.au', 'id.au',
  'co.uk', 'org.uk', 'me.uk', 'ltd.uk', 'plc.uk', 'net.uk', 'sch.uk', 'ac.uk', 'gov.uk',
  'com.cn', 'net.cn', 'org.cn', 'gov.cn', 'edu.cn', 'ac.cn',
  'com.tw', 'com.hk', 'com.sg', 'com.my', 'com.ph', 'com.vn', 'co.id', 'or.id',
  'co.jp', 'ne.jp', 'or.jp', 'ac.jp', 'go.jp', 'co.kr', 'or.kr', 're.kr',
  'com.br', 'com.mx', 'com.ar', 'com.co', 'com.pe', 'com.ec', 'com.uy',
  'co.in', 'net.in', 'org.in', 'co.nz', 'net.nz', 'org.nz', 'govt.nz',
  'co.za', 'org.za', 'com.tr', 'com.ua', 'com.ru', 'com.pl', 'com.pk',
  'com.eg', 'com.sa', 'com.ng', 'co.ke', 'com.es', 'com.pt', 'com.gr',
])

export function registrableDomain(hostname: string): string {
  const host = hostname.toLowerCase().replace(/^www\./u, '').replace(/\.$/u, '')
  const labels = host.split('.')
  if (labels.length <= 2) return host
  const lastTwo = labels.slice(-2).join('.')
  // com.au / co.uk 这类公共后缀本身不是可注册域，要再往前取一段。
  const keep = multiLabelSuffixes.has(lastTwo) ? 3 : 2
  return labels.slice(-keep).join('.')
}

export function sameRegistrableDomain(left: string | undefined, right: string | undefined): boolean {
  if (!left || !right) return false
  return registrableDomain(left) === registrableDomain(right)
}
