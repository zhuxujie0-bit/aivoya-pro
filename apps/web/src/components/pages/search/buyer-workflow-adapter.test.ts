import { describe, expect, it } from 'vitest'
import { runDemoBuyerSearch } from '@/lib/buyer-intelligence'
import { buyerRunToDossiers, buyerRunToWorkflowSteps } from './buyer-workflow-adapter'

describe('buyer workflow adapter dossiers', () => {
  it('turns a buyer search run into actionable enrichment dossiers', () => {
    const run = runDemoBuyerSearch('HVAC distributors in Little Rock Arkansas')
    const firstBuyer = run.results[0]
    const dossiers = buyerRunToDossiers(run)
    const dossier = dossiers[firstBuyer.id ?? '']

    expect(dossier.buyerName).toBe(firstBuyer.name)
    expect(dossier.sourceBadge).toBe('演示买家情报')
    expect(dossier.tradeMetrics.map((metric) => metric.label)).toEqual([
      '近 12 月进口',
      '中国来源',
      '供应商数',
      '供应商集中度',
    ])
    expect(dossier.googleGroups).toHaveLength(5)
    expect(dossier.googleGroups.flatMap((group) => group.queries).some((query) => query.query.includes(firstBuyer.name))).toBe(true)
    expect(dossier.apolloFilters.titles.length).toBeGreaterThan(0)
    expect(dossier.linkedin.titleQuery.toLowerCase()).toContain('procurement')
    expect(dossier.exportMarkdown).toContain(firstBuyer.name)
    expect(dossier.exportMarkdown).toContain('联系人筛选')
    expect(dossier.exportMarkdown).toContain('LinkedIn 检索')
    expect(dossier.exportMarkdown).not.toContain('ImportYeti')
    expect(dossier.exportMarkdown).not.toContain('Apollo')
    expect(dossier.exportMarkdown).not.toContain('Sales Navigator')
  })

  it('describes the buyer search handoff steps without marking future work complete', () => {
    const run = runDemoBuyerSearch('industrial bearing importers in Ohio')
    const firstBuyerId = run.results[0].id ?? ''

    const initialSteps = buyerRunToWorkflowSteps({ run })
    expect(initialSteps.map((step) => [step.key, step.status])).toEqual([
      ['search', 'completed'],
      ['dossier', 'next'],
      ['lead_pool', 'pending'],
      ['campaign_draft', 'pending'],
    ])

    const savedSteps = buyerRunToWorkflowSteps({
      run,
      savedBuyerIds: new Set([firstBuyerId]),
    })
    expect(savedSteps.map((step) => [step.key, step.status])).toEqual([
      ['search', 'completed'],
      ['dossier', 'completed'],
      ['lead_pool', 'completed'],
      ['campaign_draft', 'next'],
    ])
    expect(savedSteps[2].meta).toBe('1 家已入池')

    const draftedSteps = buyerRunToWorkflowSteps({
      run,
      savedBuyerIds: new Set([firstBuyerId]),
      campaignDraftBuyerIds: new Set([firstBuyerId]),
    })
    expect(draftedSteps.at(-1)?.status).toBe('completed')
    expect(draftedSteps.at(-1)?.actionLabel).toBe('去活动页审核')
  })
})
