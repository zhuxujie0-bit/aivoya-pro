import type { ContentAssetGenerationType } from '@/lib/content-assets/client'

export interface ContentAssetGenerationTypeOption {
  readonly value: ContentAssetGenerationType
  readonly label: string
  readonly description: string
}

export const generationTypeOptions: readonly ContentAssetGenerationTypeOption[] = [
  { value: 'PRODUCT_MANUAL', label: '产品手册', description: '中英文网页与 PDF' },
  { value: 'POSTER', label: '英文海报', description: '双语宣传海报图' },
  { value: 'FACTORY_TOUR', label: '工厂巡礼', description: '工厂参观视频' },
  { value: 'DIGITAL_HUMAN', label: '数字人讲解', description: '数字人产品讲解视频' },
]
