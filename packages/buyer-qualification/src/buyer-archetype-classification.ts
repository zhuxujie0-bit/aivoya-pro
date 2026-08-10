import { createHash } from 'node:crypto'
import { BUYER_ARCHETYPES, buyerArchetypeClassificationSchema, type BuyerArchetype, type BuyerArchetypeClassification } from '@aivoya/contracts'

export interface BuyerArchetypeEvidence { id: string; tenantId: string; structured: boolean; confidence: number; observedAt: string; expiresAt?: string }
export interface BuyerArchetypeAssertion { archetype: BuyerArchetype; value: boolean; evidenceRefs: string[]; reason: string }
export interface ClassifyBuyerArchetypesInput { tenantId: string; companyId: string; evaluatedAt: string; evidence: BuyerArchetypeEvidence[]; assertions: BuyerArchetypeAssertion[] }
export class BuyerArchetypeClassificationError extends Error { constructor(message: string) { super(message); this.name = 'BuyerArchetypeClassificationError' } }
const MODEL_VERSION = 'buyer-archetype/explicit-v1' as const

export function classifyBuyerArchetypes(input: ClassifyBuyerArchetypesInput): BuyerArchetypeClassification {
  const tenantId=input.tenantId.trim(), companyId=input.companyId.trim(), evaluatedAt=new Date(input.evaluatedAt)
  if (!tenantId || !companyId || Number.isNaN(evaluatedAt.getTime())) throw new BuyerArchetypeClassificationError('Tenant, company, and evaluation timestamp are required')
  const evidence = [...input.evidence].map((item) => ({ ...item, id:item.id.trim(), tenantId:item.tenantId.trim() })).sort((a,b)=>a.id.localeCompare(b.id))
  const byId = new Map<string, BuyerArchetypeEvidence>()
  for (const item of evidence) {
    if (item.tenantId !== tenantId) throw new BuyerArchetypeClassificationError(`Evidence ${item.id} belongs to another tenant`)
    if (!item.id || byId.has(item.id)) throw new BuyerArchetypeClassificationError(`Duplicate or empty evidence ID: ${item.id}`)
    if (!Number.isFinite(item.confidence) || item.confidence < 0 || item.confidence > 1) throw new BuyerArchetypeClassificationError(`Invalid confidence for ${item.id}`)
    byId.set(item.id,item)
  }
  const assertions = input.assertions.map((item) => ({ ...item, reason:item.reason.trim(), evidenceRefs:unique(item.evidenceRefs) }))
    .sort((a,b)=>a.archetype.localeCompare(b.archetype)||Number(b.value)-Number(a.value)||a.reason.localeCompare(b.reason))
  for (const assertion of assertions) {
    if (!assertion.reason || !assertion.evidenceRefs.length) throw new BuyerArchetypeClassificationError('Assertions require reason and evidence')
    for (const ref of assertion.evidenceRefs) {
      const item=byId.get(ref); if (!item) throw new BuyerArchetypeClassificationError(`Unresolved evidence reference: ${ref}`)
      if (!item.structured) throw new BuyerArchetypeClassificationError(`Assertion evidence ${ref} is not structured`)
      if (new Date(item.observedAt) > evaluatedAt) throw new BuyerArchetypeClassificationError(`Evidence ${ref} was observed after evaluation`)
    }
  }
  const assessments = BUYER_ARCHETYPES.map((archetype) => {
    const facts=assertions.filter((item)=>item.archetype===archetype)
    if (!facts.length) return { archetype, state:'UNKNOWN' as const, confidence:null, evidenceRefs:[], reason:'No explicit structured archetype assertion is available.' }
    const active=facts.filter((fact)=>fact.evidenceRefs.every((ref)=>{ const expires=byId.get(ref)!.expiresAt; return !expires || new Date(expires)>evaluatedAt }))
    const selected=active.length ? active : facts
    const refs=unique(selected.flatMap((item)=>item.evidenceRefs)); const confidence=average(refs.map((ref)=>byId.get(ref)!.confidence))
    const reasons=unique(selected.map((item)=>item.reason)).join(' | ')
    if (!active.length) return { archetype, state:'STALE' as const, confidence, evidenceRefs:refs, reason:reasons }
    const values=new Set(active.map((item)=>item.value))
    if (values.size>1) return { archetype, state:'CONTRADICTED' as const, confidence, evidenceRefs:refs, reason:reasons }
    return { archetype, state:(active[0]!.value?'PRESENT':'ABSENT') as 'PRESENT'|'ABSENT', confidence, evidenceRefs:refs, reason:reasons }
  })
  const canonicalInput={ tenantId, companyId, evaluatedAt:evaluatedAt.toISOString(), evidence, assertions }
  const warnings=assessments.filter((item)=>item.state==='STALE'||item.state==='CONTRADICTED').map((item)=>`${item.archetype}:${item.state}`)
  for (const archetype of BUYER_ARCHETYPES) {
    const facts=assertions.filter((item)=>item.archetype===archetype)
    const staleRefs=unique(facts.flatMap((fact)=>fact.evidenceRefs.filter((ref)=>{ const expiry=byId.get(ref)!.expiresAt; return Boolean(expiry&&new Date(expiry)<=evaluatedAt) })))
    if(staleRefs.length&&assessments.find((item)=>item.archetype===archetype)?.state!=='STALE') warnings.push(`${archetype}:IGNORED_STALE_EVIDENCE:${staleRefs.join(',')}`)
    if(new Set(facts.map((fact)=>fact.value)).size>1&&assessments.find((item)=>item.archetype===archetype)?.state!=='CONTRADICTED') warnings.push(`${archetype}:STALE_CONTRADICTION_VISIBLE`)
  }
  warnings.sort()
  return buyerArchetypeClassificationSchema.parse({ modelVersion:MODEL_VERSION, modelFingerprint:sha(canonical({ modelVersion:MODEL_VERSION, archetypes:BUYER_ARCHETYPES })), inputFingerprint:sha(canonical(canonicalInput)), tenantId, companyId, evaluatedAt:evaluatedAt.toISOString(), presentArchetypes:assessments.filter((item)=>item.state==='PRESENT').map((item)=>item.archetype), assessments, warnings })
}
function unique(values:string[]):string[]{ return [...new Set(values.map((v)=>v.trim()))].sort() }
function average(values:number[]):number { return Number((values.reduce((a,b)=>a+b,0)/values.length).toFixed(4)) }
function sha(value:string):string { return createHash('sha256').update(value).digest('hex') }
function canonical(value:unknown):string { return JSON.stringify(sort(value)) }
function sort(value:unknown):unknown { if(Array.isArray(value))return value.map(sort); if(!value||typeof value!=='object')return value; const r=value as Record<string,unknown>; return Object.fromEntries(Object.keys(r).sort().map((k)=>[k,sort(r[k])])) }
