import { useRef, useState } from 'react'
import { Download, FileUp, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { fmtNum } from '@/data/mock'
import type { Lead } from './leads-data'

const TEMPLATE_HEADER = '公司,国家,国家ISO,角色,联系人,职位,来源'
const TEMPLATE_EXAMPLE = 'Nordwind Automotive GmbH,德国,DE,座椅系统制造商,Jan Becker,采购经理,导入'

function downloadTemplate() {
  const csv = `\uFEFF${TEMPLATE_HEADER}\n${TEMPLATE_EXAMPLE}\n`
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = 'aivoya-线索导入模板.csv'
  a.click()
  URL.revokeObjectURL(url)
}

/** 解析模板格式 CSV → Lead[]（新发现 / 三级待验证） */
export function parseLeadsCsv(text: string): Lead[] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  if (lines.length <= 1) return []
  return lines.slice(1).map((line, i) => {
    const [company = '', country = '', iso = '', role = '', contact = '', title = '', source = '导入'] = line.split(',').map((s) => s.trim())
    return {
      id: `csv-${Date.now()}-${i}`,
      company: company || `未命名公司 ${i + 1}`,
      country: country || '—',
      countryIso: iso || '—',
      role: role || '未知',
      contact: { name: contact || '—', title: title || '—' },
      verification: ['pending', 'pending', 'pending'],
      scores: { credibility: 55, maturity: 50, priority: 52 },
      stage: '新发现',
      source: (['搜索', '导入', '转介绍'].includes(source) ? source : '导入') as Lead['source'],
      lastActivity: 'CSV 导入，待验证 · 刚刚',
      phone: null,
      email: null,
      customs: null,
      nextReview: '2025-02-15',
      intentProducts: ['座椅调角器齿板'],
      timeline: [{ date: '今天', text: 'CSV 批量导入，进入待验证队列', current: true }],
      aiInsight: '新导入线索，建议先运行三级验证再进入触达序列。',
      dealProbability: 5,
    }
  })
}

interface ImportCsvDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onImport: (leads: Lead[]) => void
}

/** 导入 CSV（leads.md §0：outline「导入 CSV」） */
export function ImportCsvDialog({ open, onOpenChange, onImport }: ImportCsvDialogProps) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [dragOver, setDragOver] = useState(false)

  const handleFile = (file: File) => {
    const reader = new FileReader()
    reader.onload = () => {
      const leads = parseLeadsCsv(String(reader.result ?? ''))
      if (leads.length === 0) {
        toast.error('未解析到有效数据行', { description: '请使用模板格式：公司,国家,国家ISO,角色,联系人,职位,来源' })
        return
      }
      onImport(leads)
      onOpenChange(false)
      toast.success(`成功导入 ${fmtNum(leads.length)} 条线索`, { description: '已进入待验证队列，可勾选后运行三级验证' })
    }
    reader.onerror = () => toast.error('文件读取失败')
    reader.readAsText(file)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="rounded-xl sm:max-w-[520px]">
        <DialogHeader>
          <DialogTitle>导入 CSV</DialogTitle>
          <DialogDescription>
            批量导入线索至「待验证」队列，导入后可运行三级可信验证。
          </DialogDescription>
        </DialogHeader>

        <div
          onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault()
            setDragOver(false)
            const file = e.dataTransfer.files?.[0]
            if (file) handleFile(file)
          }}
          className={`flex flex-col items-center justify-center rounded-lg border border-dashed px-6 py-10 text-center transition-colors duration-fast ${
            dragOver ? 'border-pine-600 bg-pine-50' : 'border-sand-300 bg-sand-50'
          }`}
        >
          <FileUp size={32} strokeWidth={1.5} className="text-sand-400" />
          <p className="mt-3 text-body-sm text-sand-700">拖拽 CSV 文件到此处，或</p>
          <Button variant="outline" size="sm" className="mt-3" onClick={() => fileRef.current?.click()}>
            <Upload size={14} />
            选择文件
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) handleFile(file)
              e.target.value = ''
            }}
          />
        </div>

        <div className="rounded-lg bg-sand-50 px-3.5 py-2.5 text-caption text-sand-600">
          <p className="font-medium text-sand-700">模板格式（首行为表头）</p>
          <p className="mt-1 font-mono text-[11px] leading-5">{TEMPLATE_HEADER}</p>
          <p className="font-mono text-[11px] leading-5 text-sand-500">{TEMPLATE_EXAMPLE}</p>
        </div>

        <DialogFooter>
          <Button variant="ghost" className="text-sand-600" onClick={downloadTemplate}>
            <Download size={14} />
            下载模板
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
