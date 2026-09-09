/**
 * 主进程的用户可见文案。
 *
 * 只有原生对话框、导出表头这类**主进程自己产出**的字符串在这里；
 * 界面文案在 renderer/i18n。`console.warn('[collect] …')` 这类诊断日志不翻译——
 * 它们是给开发排障看的，中文更好读。
 */
import type { DesktopSettings } from './storage/settings-repository.js'

type Locale = DesktopSettings['locale']

const messages = {
  'dialog.pickImages.title': { 'zh-CN': '选择产品图片', 'en-US': 'Choose product images' },
  'dialog.pickImages.filter': { 'zh-CN': '产品图片', 'en-US': 'Product images' },
  'dialog.exportCsv.title': { 'zh-CN': '导出线索 CSV', 'en-US': 'Export leads as CSV' },
  'dialog.exportExcel.title': { 'zh-CN': '导出线索 Excel', 'en-US': 'Export leads as Excel' },
  'task.untitled': { 'zh-CN': '未命名采集', 'en-US': 'Untitled collection' },
  'pool.col.company': { 'zh-CN': '企业', 'en-US': 'Company' },
  'pool.col.website': { 'zh-CN': '官网', 'en-US': 'Website' },
  'pool.col.email': { 'zh-CN': '邮箱', 'en-US': 'Email' },
  'pool.col.phone': { 'zh-CN': '电话', 'en-US': 'Phone' },
  'pool.col.social': { 'zh-CN': '社媒', 'en-US': 'Social' },
  'pool.col.address': { 'zh-CN': '地址', 'en-US': 'Address' },
  'pool.col.source': { 'zh-CN': '来源', 'en-US': 'Source' },
  'pool.col.batch': { 'zh-CN': '采集批次', 'en-US': 'Batch' },
  'pool.col.updated': { 'zh-CN': '更新时间', 'en-US': 'Updated' },
} as const satisfies Record<string, Record<Locale, string>>

export type MainMessageKey = keyof typeof messages

export function tMain(locale: Locale, key: MainMessageKey): string {
  return messages[key][locale]
}

/** 导出表头。跟随界面语言——英文界面导出的表发给海外同事要能直接看懂。 */
export const POOL_COLUMN_KEYS = [
  'pool.col.company', 'pool.col.website', 'pool.col.email', 'pool.col.phone',
  'pool.col.social', 'pool.col.address', 'pool.col.source', 'pool.col.batch', 'pool.col.updated',
] as const satisfies readonly MainMessageKey[]

export function poolColumns(locale: Locale): readonly string[] {
  return POOL_COLUMN_KEYS.map((key) => tMain(locale, key))
}
