/**
 * 把默认 Electron UA 洗成干净的 Chrome UA。
 *
 * 默认长这样：`...(KHTML, like Gecko) Aivoya/1.0.2 Chrome/138.0.7204.251 Electron/37.10.3 Safari/537.36`。
 * `Electron/*` 和产品名 token 会让 LinkedIn/Google 判成内嵌/非标准浏览器，从而强制升级验证
 * （passkey/安全密钥，在内嵌 Electron 里跑不动），甚至直接判定不安全。去掉这两段就还原成普通
 * Chrome：`...(KHTML, like Gecko) Chrome/138.0.7204.251 Safari/537.36`。保留真实 Chrome 版本，不写死。
 */
export function realisticUserAgent(raw: string): string {
  return raw
    .replace(/ Electron\/[\d.]+/i, '')
    // 去掉 `) ` 与 `Chrome/` 之间插入的产品名 token（标准 Chrome UA 这里是空的）。
    .replace(/(\) )[^ ]+\/[\d.]+ (Chrome\/)/i, '$1$2')
}
