import type { PageDocument, PageElement } from './dom-types.js'
import type { PageScript } from './injectable.js'

/**
 * 找出 Lens 的图片上传字段。
 *
 * 与其它页面脚本不同，这个返回的是 **DOM 元素本身**——调用方走 CDP 的
 * `Runtime.evaluate` 拿它的 objectId，再用 `DOM.setFileInputFiles` 塞文件，
 * 所以返回值不需要（也不能）JSON 序列化。
 */
export function findImageUploadInput(document: PageDocument): PageElement {
  const inputs = [...document.querySelectorAll('input[type="file"]')]
  // Google Lens 的经典上传字段是 encoded_image；首页新版上传框在它前面，优先选它。
  const input = inputs.find((node) => node.name === 'encoded_image') ?? inputs[0]
  if (!input) throw new Error('RECOGNIZED_FILE_INPUT_MISSING')
  return input
}

export const imageUploadInputScript: PageScript<PageElement> = { entry: findImageUploadInput }
