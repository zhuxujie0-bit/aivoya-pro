import { describe, expect, it } from 'vitest'
import { attachmentPreviewKind, canPreviewInline } from './attachment-preview'

/**
 * 这组用例守的是「点附件应该在站内看到东西」这件事的两个边界：
 * 该能预览的别退化成下载，不该预览的别点了没反应。
 */
describe('会话附件的预览方式判定', () => {
  it('手册 PDF 与海报图片都能站内预览——这正是「至少对齐内容资产库」的那两类', () => {
    expect(attachmentPreviewKind({ name: 'brochure-en-US.pdf', mimeType: 'application/pdf' })).toBe('pdf')
    expect(attachmentPreviewKind({ name: 'poster.png', mimeType: 'image/png' })).toBe('image')
  })

  it('mimeType 缺失时按扩展名兜底', () => {
    // 入站邮件解析不出 Content-Type 是常态，live-data 里 mimeType 缺失就整个字段不带。
    // 只认 mimeType 会让一个正常的 PDF 显示成「不支持预览」——产品看起来缺功能，
    // 实际只是我们没拿到那行头。
    expect(attachmentPreviewKind({ name: 'brochure-en-US.pdf' })).toBe('pdf')
    expect(attachmentPreviewKind({ name: 'photo.JPEG' })).toBe('image')
    expect(attachmentPreviewKind({ name: 'demo.mp4' })).toBe('video')
  })

  it('mimeType 在时以它为准，不被扩展名推翻', () => {
    // 浏览器最终按服务端发出的 Content-Type 解释内容。若扩展名说是 pdf 而实际发的是
    // octet-stream，塞进 iframe 只会得到一个下载提示或空白框。
    expect(attachmentPreviewKind({ name: 'report.pdf', mimeType: 'application/octet-stream' })).toBe('unsupported')
  })

  it('浏览器渲染不了的格式如实归为不支持，由界面给下载入口', () => {
    // 这类必须留逃生口：否则用户点开一个空白框，既看不到也拿不走。
    for (const name of ['drawing.dwg', 'quote.xlsx', 'spec.docx', 'bundle.zip']) {
      expect(canPreviewInline({ name })).toBe(false)
    }
  })

  it('没有扩展名也不会误判成可预览', () => {
    expect(attachmentPreviewKind({ name: 'attachment' })).toBe('unsupported')
    // 隐藏文件那样以点开头的名字，点不算扩展名分隔符。
    expect(attachmentPreviewKind({ name: '.pdf' })).toBe('unsupported')
  })
})
