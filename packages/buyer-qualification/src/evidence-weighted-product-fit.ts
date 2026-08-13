import { createHash } from 'node:crypto'
import { PRODUCT_FIT_CRITERIA, evidenceWeightedProductFitResultSchema, type EvidenceWeightedProductFitResult } from '@aivoya/contracts'

type CriterionKey=(typeof PRODUCT_FIT_CRITERIA)[number]
type FactState='OBSERVED'|'UNKNOWN'|'CONTRADICTED'|'STALE'|'NOT_APPLICABLE'
export interface ProductFitEvidence { id:string; tenantId:string; structured:boolean; confidence:number; observedAt:string; expiresAt?:string }
export interface ProductFitCriterionInput { state:FactState; strength?:number; evidenceRefs:string[]; reason:string; hardRequirement?:boolean }
export interface EvaluateProductFitInput { tenantId:string; productId:string; companyId:string; evaluatedAt:string; evidence:ProductFitEvidence[]; criteria:Record<CriterionKey,ProductFitCriterionInput> }
export class ProductFitEvidenceError extends Error { constructor(message:string){super(message);this.name='ProductFitEvidenceError'} }
const VERSION='evidence-weighted-product-fit/v1' as const
const WEIGHTS:Record<CriterionKey,number>={PRODUCT_IDENTITY:30,HS_COMPATIBILITY:20,PRODUCT_FAMILY:15,APPLICATION:15,TECHNICAL_COMPATIBILITY:15,BUYER_ARCHETYPE:5}

export function evaluateEvidenceWeightedProductFit(input:EvaluateProductFitInput):EvidenceWeightedProductFitResult{
  const evaluated=new Date(input.evaluatedAt), tenantId=input.tenantId.trim()
  if(!tenantId||!input.productId.trim()||!input.companyId.trim()||Number.isNaN(evaluated.getTime()))throw new ProductFitEvidenceError('Scope and evaluation timestamp are required')
  const evidence=[...input.evidence].sort((a,b)=>a.id.localeCompare(b.id)), byId=new Map<string,ProductFitEvidence>()
  for(const item of evidence){if(item.tenantId!==tenantId)throw new ProductFitEvidenceError(`Evidence ${item.id} belongs to another tenant`);if(!item.structured)throw new ProductFitEvidenceError(`Evidence ${item.id} is not structured`);if(byId.has(item.id))throw new ProductFitEvidenceError(`Duplicate evidence ${item.id}`);if(item.confidence<0||item.confidence>1)throw new ProductFitEvidenceError(`Invalid confidence ${item.id}`);byId.set(item.id,item)}
  const criteria=PRODUCT_FIT_CRITERIA.map((key)=>{
    const fact=input.criteria[key], refs=unique(fact.evidenceRefs), weight=WEIGHTS[key]
    for(const ref of refs){const ev=byId.get(ref);if(!ev)throw new ProductFitEvidenceError(`Unresolved evidence ${ref}`);if(new Date(ev.observedAt)>evaluated)throw new ProductFitEvidenceError(`Future evidence ${ref}`)}
    let state=fact.state
    if(state==='OBSERVED'&&refs.some((ref)=>{const expiry=byId.get(ref)!.expiresAt;return Boolean(expiry&&new Date(expiry)<=evaluated)}))state='STALE'
    if(state==='OBSERVED'&&(fact.strength===undefined||fact.strength<0||fact.strength>100||!refs.length))throw new ProductFitEvidenceError(`${key} observed facts require strength and evidence`)
    const known=state==='OBSERVED', confidence=known?round(avg(refs.map((ref)=>byId.get(ref)!.confidence))*100):0
    return {key,weight,state,strength:known?fact.strength!:null,coverage:known?100:state==='NOT_APPLICABLE'?100:0,confidence,evidenceRefs:refs,reason:fact.reason.trim()}
  })
  const applicable=criteria.filter((c)=>c.state!=='NOT_APPLICABLE'), known=criteria.filter((c)=>c.state==='OBSERVED')
  const applicableWeight=sum(applicable.map(c=>c.weight)), knownWeight=sum(known.map(c=>c.weight))
  const qualificationStrength=knownWeight?round(sum(known.map(c=>c.strength!*c.weight))/knownWeight):null
  const evidenceCoverage=applicableWeight?round(knownWeight/applicableWeight*100):100
  const evidenceConfidence=knownWeight?round(sum(known.map(c=>c.confidence*c.weight))/knownWeight):0
  const hardMismatchCriteria=PRODUCT_FIT_CRITERIA.filter((key)=>input.criteria[key].hardRequirement&&criteria.find(c=>c.key===key)?.state==='OBSERVED'&&criteria.find(c=>c.key===key)?.strength===0)
  const canonicalInput={tenantId,productId:input.productId.trim(),companyId:input.companyId.trim(),evaluatedAt:evaluated.toISOString(),evidence,criteria}
  return evidenceWeightedProductFitResultSchema.parse({modelVersion:VERSION,modelFingerprint:sha(canonical({version:VERSION,weights:WEIGHTS})),inputFingerprint:sha(canonical(canonicalInput)),tenantId,productId:input.productId.trim(),companyId:input.companyId.trim(),evaluatedAt:evaluated.toISOString(),qualificationStrength,evidenceCoverage,evidenceConfidence,criteria,evidenceGaps:criteria.filter(c=>c.state==='UNKNOWN'||c.state==='CONTRADICTED'||c.state==='STALE').map(c=>c.key),hardMismatchCriteria,warnings:criteria.filter(c=>c.state==='STALE'||c.state==='CONTRADICTED').map(c=>`${c.key}:${c.state}`)})
}
function unique(v:string[]):string[]{return [...new Set(v.map(x=>x.trim()))].sort()} function sum(v:number[]):number{return v.reduce((a,b)=>a+b,0)} function avg(v:number[]):number{return sum(v)/v.length} function round(v:number):number{return Number(v.toFixed(4))} function sha(v:string):string{return createHash('sha256').update(v).digest('hex')} function canonical(v:unknown):string{return JSON.stringify(sort(v))} function sort(v:unknown):unknown{if(Array.isArray(v))return v.map(sort);if(!v||typeof v!=='object')return v;const r=v as Record<string,unknown>;return Object.fromEntries(Object.keys(r).sort().map(k=>[k,sort(r[k])]))}
