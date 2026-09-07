import { useRef, useState } from 'react'
import { Download, FileUp, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { importTask3LeadsCsv, normalizeTask3ApiBaseUrl, type LeadImportSummaryDto } from '@/lib/search-leads/client'

const TEMPLATE_HEADER = '公司,官网,国家,国家ISO,角色,联系人,职位,邮箱,来源'
const TEMPLATE_EXAMPLE = 'Nordwind Automotive GmbH,nordwind.example,德国,DE,座椅系统制造商,Jan Becker,采购经理,jan@nordwind.example,导入'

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

interface ImportCsvDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onImported: (result: LeadImportSummaryDto) => void
}

/** 导入 CSV（leads.md §0：outline「导入 CSV」） */
export function ImportCsvDialog({ open, onOpenChange, onImported }: ImportCsvDialogProps) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [dragOver, setDragOver] = useState(false)
  const [importing, setImporting] = useState(false)

  const handleFile = (file: File) => {
    const reader = new FileReader()
    reader.onload = async () => {
      setImporting(true)
      try {
        const result = await importTask3LeadsCsv(String(reader.result ?? ''), {
          apiBaseUrl: normalizeTask3ApiBaseUrl(import.meta.env.VITE_API_BASE_URL),
        })
        if (!result.ok) {
          toast.error('导入失败', { description: result.error?.message || '请检查 CSV 格式后重试' })
          return
        }
        const summary = { imported: result.imported, skipped: result.skipped, errors: result.errors }
        onImported(summary)
        onOpenChange(false)
        toast.success(`导入 ${summary.imported} 条，跳过 ${summary.skipped} 条`)
      } catch (error) {
        toast.error('导入失败', { description: error instanceof Error ? error.message : '请检查后端连接' })
      } finally {
        setImporting(false)
      }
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
          <Button variant="outline" size="sm" className="mt-3" disabled={importing} onClick={() => fileRef.current?.click()}>
            <Upload size={14} />
            选择文件
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept=".csv,text/csv"
            aria-label="选择 CSV 文件"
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
