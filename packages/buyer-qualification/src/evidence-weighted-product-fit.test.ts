import { describe, expect, it } from 'vitest'
import { evaluateEvidenceWeightedProductFit, ProductFitEvidenceError } from './evidence-weighted-product-fit.js'

const evidence=(id:string, overrides={})=>({id,tenantId:'tenant-a',structured:true,confidence:0.9,observedAt:'2026-08-01T00:00:00.000Z',...overrides})
const input=()=>({tenantId:'tenant-a',productId:'product-a',companyId:'company-a',evaluatedAt:'2026-08-07T08:00:00.000Z',evidence:[evidence('ev')],criteria:{
  PRODUCT_IDENTITY:{state:'OBSERVED' as const,strength:100,evidenceRefs:['ev'],reason:'Exact normalized product.'},
  HS_COMPATIBILITY:{state:'UNKNOWN' as const,evidenceRefs:[],reason:'No HS evidence.'},
  PRODUCT_FAMILY:{state:'OBSERVED' as const,strength:100,evidenceRefs:['ev'],reason:'Family match.'},
  APPLICATION:{state:'UNKNOWN' as const,evidenceRefs:[],reason:'Missing application.'},
  TECHNICAL_COMPATIBILITY:{state:'UNKNOWN' as const,evidenceRefs:[],reason:'Missing requirements.',hardRequirement:true},
  BUYER_ARCHETYPE:{state:'OBSERVED' as const,strength:100,evidenceRefs:['ev'],reason:'Explicit distributor.'},
}})

describe('evidence weighted product fit',()=>{
  it('keeps high known strength separate from sparse coverage',()=>{const r=evaluateEvidenceWeightedProductFit(input());expect(r.qualificationStrength).toBe(100);expect(r.evidenceCoverage).toBeLessThan(70);expect(r.evidenceGaps).toContain('HS_COMPATIBILITY')})
  it('keeps confirmed technical mismatch distinct and non-compensating',()=>{const v=input();v.criteria.TECHNICAL_COMPATIBILITY={state:'OBSERVED',strength:0,evidenceRefs:['ev'],reason:'Required UL is explicitly unsupported.',hardRequirement:true};const r=evaluateEvidenceWeightedProductFit(v);expect(r.hardMismatchCriteria).toEqual(['TECHNICAL_COMPATIBILITY']);expect(r.criteria.find(c=>c.key==='TECHNICAL_COMPATIBILITY')?.strength).toBe(0)})
  it('marks expired facts STALE using caller time',()=>{const v=input();v.evidence=[evidence('ev',{expiresAt:'2026-08-02T00:00:00.000Z'})];expect(evaluateEvidenceWeightedProductFit(v).criteria.find(c=>c.key==='PRODUCT_IDENTITY')?.state).toBe('STALE')})
  it('rejects tenant mismatches and is order deterministic',()=>{const v=input();v.evidence=[evidence('ev',{tenantId:'tenant-b'})];expect(()=>evaluateEvidenceWeightedProductFit(v)).toThrow(ProductFitEvidenceError);const a=input();a.evidence.push(evidence('ev2'));a.criteria.PRODUCT_IDENTITY.evidenceRefs=['ev2','ev'];const b=structuredClone(a);b.evidence.reverse();b.criteria.PRODUCT_IDENTITY.evidenceRefs.reverse();expect(evaluateEvidenceWeightedProductFit(a)).toEqual(evaluateEvidenceWeightedProductFit(b))})
})
