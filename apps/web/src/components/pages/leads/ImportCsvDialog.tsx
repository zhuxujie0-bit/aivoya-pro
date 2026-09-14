import { useRef, useState, useLayoutEffect } from 'react'
import { Download, FileUp, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { importTask3LeadsCsv, normalizeTask3ApiBaseUrl, type LeadImportSummaryDto } from '@/lib/search-leads/client'
import { useLanguage } from '@/i18n/LanguageProvider'

// These identities belong to the built-in example; uploaded CSV rows never pass through this template.
const TEMPLATE_IDENTITIES = {
  company: 'Nordwind Automotive GmbH',
  website: 'nordwind.example',
  countryIso: 'DE',
  contact: 'Jan Becker',
  email: 'jan@nordwind.example',
}

function downloadTemplate(filename: string, header: string, example: string) {
  const csv = `\uFEFF${header}\n${example}\n`
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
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
  const { t } = useLanguage()
  const tRef = useRef(t)
  useLayoutEffect(() => { tRef.current = t }, [t])
  const templateHeader = t('leads.importTemplateHeader')
  const templateExample = t('leads.importTemplateExample', TEMPLATE_IDENTITIES)
  const fileRef = useRef<HTMLInputElement>(null)
  const [dragOver, setDragOver] = useState(false)
  const [importing, setImporting] = useState(false)

  const submitCsv = async (csvText: string) => {
    setImporting(true)
    try {
      const result = await importTask3LeadsCsv(csvText, {
        apiBaseUrl: normalizeTask3ApiBaseUrl(import.meta.env.VITE_API_BASE_URL),
      })
      if (!result.ok) {
        toast.error(tRef.current('leads.importFailed'), { description: result.error?.message || tRef.current('leads.checkCsvFormat') })
        return
      }
      const summary = { imported: result.imported, skipped: result.skipped, errors: result.errors }
      onImported(summary)
      onOpenChange(false)
      toast.success(tRef.current('leads.importSummary', { imported: summary.imported, skipped: summary.skipped }))
    } catch (error) {
      toast.error(tRef.current('leads.importFailed'), { description: error instanceof Error ? error.message : tRef.current('leads.checkBackendConnection') })
    } finally {
      setImporting(false)
    }
  }

  // CSV 直接按文本解析；Excel(.xls/.xlsx) 是二进制，用 SheetJS 把首个工作表转成 CSV
  // 再走同一条导入链路。SheetJS 按需动态加载，不进入主包。
  const handleFile = (file: File) => {
    const isExcel = /\.(xlsx|xls)$/i.test(file.name)
      || file.type === 'application/vnd.ms-excel'
      || file.type === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    if (isExcel) {
      setImporting(true)
      void file.arrayBuffer()
        .then(async (buffer) => {
          const XLSX = await import('xlsx')
          const workbook = XLSX.read(buffer, { type: 'array' })
          const sheet = workbook.Sheets[workbook.SheetNames[0]]
          if (!sheet) throw new Error(tRef.current('leads.excelNoReadableSheet'))
          return XLSX.utils.sheet_to_csv(sheet)
        })
        .then((csvText) => submitCsv(csvText))
        .catch((error) => {
          toast.error(tRef.current('leads.importFailed'), { description: error instanceof Error ? error.message : tRef.current('leads.checkCsvFormat') })
          setImporting(false)
        })
      return
    }
    const reader = new FileReader()
    reader.onload = () => { void submitCsv(String(reader.result ?? '')) }
    reader.onerror = () => toast.error(tRef.current('leads.fileReadFailed'))
    reader.readAsText(file)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="rounded-xl sm:max-w-[520px]">
        <DialogHeader>
          <DialogTitle>{t('leads.importCsv')}</DialogTitle>
          <DialogDescription>
            {t('leads.importCsvDescription')}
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
          <p className="mt-3 text-body-sm text-sand-700">{t('leads.dropCsvHere')}</p>
          <Button variant="outline" size="sm" className="mt-3" disabled={importing} onClick={() => fileRef.current?.click()}>
            <Upload size={14} />
            {t('leads.chooseFile')}
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept=".csv,.xls,.xlsx,text/csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            aria-label={t('leads.chooseCsvFile')}
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) handleFile(file)
              e.target.value = ''
            }}
          />
        </div>

        <div className="rounded-lg bg-sand-50 px-3.5 py-2.5 text-caption text-sand-600">
          <p className="font-medium text-sand-700">{t('leads.templateFormat')}</p>
          <p className="mt-1 font-mono text-[11px] leading-5">{templateHeader}</p>
          <p className="font-mono text-[11px] leading-5 text-sand-500">{templateExample}</p>
        </div>

        <DialogFooter>
          <Button variant="ghost" className="text-sand-600" onClick={() => downloadTemplate(t('leads.importTemplateFilename'), templateHeader, templateExample)}>
            <Download size={14} />
            {t('leads.downloadTemplate')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
