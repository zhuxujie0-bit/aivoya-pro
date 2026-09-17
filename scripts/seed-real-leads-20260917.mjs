#!/usr/bin/env node
// 把公开渠道采集并逐条验证过的真实买家数据写入本地 aivoya_web，供 localhost 端到端测试。
//
// 为什么需要它：本地库原先只有 7 条 Google Maps 抓来的本地商户（肉店、面包店、成人用品店），
// 没有域名、没有邮箱，且 4 条 Lead 的 contactId 指向根本不存在的 contact-test-xxx（悬空引用），
// 所以「客户库 → 分组 → 受众 → 活动」这条链路在本地没有一条数据能真正走通。
//
// 数据来源与边界（全部可复核，不含任何编造值）：
//   公司信息  取自各公司官网的 Kontakt / Impressum / Contatti 页原文，含工商注册号（NIP / IČO / P.IVA）
//   邮箱      只用官网明文公示的地址，绝不按 firstname@domain 之类规则拼接
//   验证      每个邮箱都实际调用 ZeroBounce /v2/validate，仅保留 status=valid 的
//   联系人姓名 只在官网把「姓名 ↔ 邮箱」明确对应时才写；否则留空，由 contactDisplayName 降级为邮箱
//
// 行业选择依据：本地 SearchJob 历史里出现过「美国拉斯维加斯卖灭蚊器的厂商」，products 表为空，
// 说明没有既定买家画像。故统一取「虫害防治 / 防虫用品的海外进口批发商」——真实外贸品类，
// 且与该历史搜索词一致。
//
// 幂等：全部 upsert。回退见文件末尾注释里的 DELETE 语句。
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const TENANT = 'default'
// 开发态 web 服务固定用 developmentActorFromEnv 解析身份（DEVELOPMENT_USER_ID），
// 与登录的是谁无关。写成别的值，界面上就一条都看不到。
const USER = 'development-user'
const SOURCE_ID = 'source-public-harvest-20260917'
const NOW = '2026-09-17 08:30:00'

/** 采集于 2026-09-17。address/phone/regNo 留空表示官网未公示，不猜。 */
const COMPANIES = [
  {
    slug: 'dezder', name: 'DEZ-DER sp. z o.o.', domain: 'dezder.pl',
    country: 'Poland', city: 'Borowie', address: 'ul. Łopacianka 62, 08-412 Borowie',
    phone: '+48 25 685 01 01', regNo: 'NIP 8262214539',
    category: 'Hurtownia preparatów DDD', industry: 'Pest control wholesale',
    contacts: [
      { slug: 'iwona', name: 'Iwona Wasąg', title: 'Key Account Manager', email: 'iwona@dezder.pl', phone: '+48 793 176 276' },
      { slug: 'marcin', name: 'Marcin Depner', title: 'Dyrektor ds. E-commerce', email: 'marcin@dezder.pl', phone: '+48 503 033 393' },
      { slug: 'wanda', name: 'Wanda Nakonieczna', title: 'Sales Executive', email: 'wn@dezder.pl', phone: '+48 793 276 576' },
      { slug: 'andrzej', name: 'Andrzej Chełchowski', title: 'Sales Representative', email: 'andrzej@dezder.pl', phone: '+48 503 033 703' },
      { slug: 'monika', name: 'Monika Szymańska', title: 'Specjalista ds. E-commerce', email: 'monika@dezder.pl', phone: '+48 608 123 608' },
      { slug: 'wiola', name: 'Wioleta Rogala', title: 'Sales Representative', email: 'wiola@dezder.pl', phone: '+48 503 033 153' },
    ],
  },
  {
    slug: 'ifarmer', name: 'iFarmer', domain: 'ifarmer.pl',
    country: 'Poland', city: 'Pińczyce', address: 'ul. Ogrodowa 41, 42-350 Pińczyce',
    phone: '+48 605 677 468', regNo: '',
    category: 'Hurtownia środków owadobójczych', industry: 'Pest control wholesale',
    // 官网公示了这些直邮，但未把邮箱与具体姓名对应起来，故 name 留空。
    contacts: [
      { slug: 'bereza', name: '', title: '', email: 'a.bereza@ifarmer.pl', phone: '' },
      { slug: 'wnuk', name: '', title: '', email: 'b.wnuk@ifarmer.pl', phone: '' },
      { slug: 'dszmal', name: '', title: '', email: 'd.szmal@ifarmer.pl', phone: '' },
      { slug: 'mszmal', name: '', title: '', email: 'm.szmal@ifarmer.pl', phone: '' },
      { slug: 'dygas', name: '', title: '', email: 'p.dygas@ifarmer.pl', phone: '' },
    ],
  },
  {
    slug: 'tedan', name: 'TEDAN SP. Z O.O.', domain: 'tedan.pl',
    country: 'Poland', city: 'Babice Nowe', address: 'ul. Kameralna 38/1, 05-082 Babice Nowe',
    phone: '+48 22 304 97 18', regNo: 'NIP 1182224199',
    category: 'Hurtownia środków owadobójczych', industry: 'Pest control wholesale',
    contacts: [{ slug: 'office', name: '', title: '', email: 'tedan@tedan.pl', phone: '' }],
  },
  {
    slug: 'pryskanie', name: 'ERPOL (Pryskanie.pl)', domain: 'pryskanie.pl',
    country: 'Poland', city: 'Warszawa', address: 'al. Solidarności 113d, 00-140 Warszawa',
    phone: '+48 510 558 588', regNo: '',
    category: 'Usługi i sklep DDD', industry: 'Pest control services',
    contacts: [{ slug: 'jasinski', name: 'M. Jasiński', title: '', email: 'm.jasinski@pryskanie.pl', phone: '' }],
  },
  {
    slug: 'pryskaj', name: 'Pryskaj.pl', domain: 'pryskaj.pl',
    country: 'Poland', city: 'Warszawa', address: 'al. Solidarności 113d, 00-140 Warszawa',
    phone: '+48 22 846 15 83', regNo: '',
    category: 'Sklep ze środkami owadobójczymi', industry: 'Pest control retail',
    contacts: [{ slug: 'shop', name: '', title: '', email: 'sklep@pryskaj.pl', phone: '' }],
  },
  {
    slug: 'insektpol', name: 'Insektpol', domain: 'insektpol.pl',
    country: 'Poland', city: 'Warszawa', address: '',
    phone: '+48 505 177 654', regNo: '',
    category: 'Dezynsekcja i deratyzacja', industry: 'Pest control services',
    contacts: [
      { slug: 'warszawa', name: '', title: '', email: 'warszawa@insektpol.pl', phone: '+48 505 177 654' },
      { slug: 'gdansk', name: '', title: '', email: 'gdansk@insektpol.pl', phone: '+48 538 431 077' },
    ],
  },
  {
    slug: 'vespaddd', name: 'PHU Vespa DDD Wojciech Woźniak', domain: 'vespaddd.com.pl',
    country: 'Poland', city: 'Dobiegniew', address: 'Mierzęcin 45, 66-520 Dobiegniew',
    phone: '', regNo: 'NIP 5940007383',
    category: 'Dystrybucja preparatów DDD', industry: 'Pest control wholesale',
    contacts: [{ slug: 'lukasz', name: '', title: '', email: 'lukasz@vespaddd.com.pl', phone: '' }],
  },
  {
    slug: 'midan', name: 'MIDAN PEST CONTROL', domain: 'stopowadom.pl',
    country: 'Poland', city: 'Warszawa', address: 'ul. Hery 25b/74, 01-497 Warszawa',
    phone: '+48 506 270 305', regNo: '',
    category: 'Sklep i usługi DDD', industry: 'Pest control services',
    contacts: [{ slug: 'office', name: '', title: '', email: 'midan.uslugi@gmail.com', phone: '' }],
  },
  {
    slug: 'deratiz', name: 'DERATIZ Pest Control s.r.o.', domain: 'deratiz.cz',
    country: 'Czechia', city: 'Praha', address: 'Na Valech 45/32, 160 00 Praha 6',
    phone: '+420 732 555 991', regNo: 'IČO 02836807',
    category: 'Deratizace a dezinsekce', industry: 'Pest control services',
    contacts: [{ slug: 'office', name: '', title: '', email: 'deratiz@deratiz.cz', phone: '+420 732 555 991' }],
  },
  {
    slug: 'krejsashop', name: 'Krejsashop.cz', domain: 'krejsashop.cz',
    country: 'Czechia', city: '', address: '',
    phone: '+420 777 586 042', regNo: '',
    category: 'Přípravky na hubení škůdců', industry: 'Pest control retail',
    // 业务邮箱用的是 seznam.cz 免费邮箱，与公司域名不同——中小商户的真实常态。
    contacts: [{ slug: 'jindrich', name: '', title: '', email: 'jindrich@seznam.cz', phone: '' }],
  },
  {
    slug: 'servizipid', name: 'Servizi PID', domain: 'servizipid.it',
    country: 'Italy', city: 'Matino', address: 'via Kennedy 67, 73046 Matino (LE)',
    phone: '+39 0836 1902227', regNo: '',
    category: 'Prodotti per disinfestazione', industry: 'Pest control wholesale',
    contacts: [{ slug: 'office', name: '', title: '', email: 'servizipid@gmail.com', phone: '+39 338 2357441' }],
  },
  {
    slug: 'paolomuratori', name: 'Paolo Muratori', domain: 'paolomuratori.com',
    country: 'Italy', city: 'Pesaro', address: 'Via Toscana 87, 61122 Pesaro (PU)',
    phone: '+39 0721 453344', regNo: 'P.IVA 02703620415',
    category: 'Disinfestanti e derattizzanti', industry: 'Pest control wholesale',
    contacts: [{ slug: 'clienti', name: '', title: '', email: 'servizioclienti@paolomuratori.com', phone: '+39 0721 453344' }],
  },
  {
    slug: 'myggfri', name: 'Myggfri.nu (3wShop AB)', domain: 'myggfri.nu',
    country: 'Sweden', city: 'Mölndal', address: 'Göteborgsvägen 89, 431 30 Mölndal',
    phone: '+46 31 788 16 30', regNo: '',
    category: 'Myggfällor och insektsskydd', industry: 'Insect control retail',
    contacts: [{ slug: 'kundservice', name: '', title: '', email: 'kundservice@myggfri.nu', phone: '+46 31 788 16 30' }],
  },
  {
    slug: 'killgerm-iberia', name: 'Killgerm Iberia', domain: 'killgerm.com',
    country: 'Spain', city: '', address: '',
    phone: '', regNo: '',
    category: 'Mayorista control de plagas', industry: 'Pest control wholesale',
    contacts: [{ slug: 'iberia', name: '', title: '', email: 'killgerm.iberia@killgerm.com', phone: '' }],
  },
  {
    slug: 'insektenschutz-kerpen', name: 'Insekten-Schutz-Kerpen', domain: 'insektenschutz-kerpen.de',
    country: 'Germany', city: 'Bremen', address: 'Fritz-Thiele-Straße 3, 28279 Bremen',
    phone: '+49 221 65051344', regNo: '',
    category: 'Insektenschutz', industry: 'Insect screen supplier',
    // Impressum 的负责人是 Emanuel Stojku，但官网未说明这个 yahoo 地址归属于他本人，故不绑定姓名。
    contacts: [{ slug: 'office', name: '', title: '', email: 'iskerpen@yahoo.de', phone: '' }],
  },
]

const q = (v) => (v === null || v === undefined || v === '' ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`)
const norm = (v) => v.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\s+/g, ' ').trim()
const storageId = (id) => JSON.stringify([TENANT, id])

/**
 * 按已核实的证据条数打分，不凭感觉给数。
 * 每条 reason 都对应一个能在数据里查到的事实，便于铭哥回头核对分数来路。
 */
function score(company, contact) {
  const reasons = ['业务与搜索行业相关']
  let credibility = 40, maturity = 30
  if (company.domain) { credibility += 15; reasons.push('官网/域名已找到') }
  credibility += 15; reasons.push('邮箱经 ZeroBounce 验证为 valid')
  if (company.regNo) { credibility += 10; reasons.push('已获取工商注册号') }
  if (company.phone || contact.phone) { credibility += 5; reasons.push('公开电话可用于电话或 WhatsApp 复核') }
  if (contact.name) { credibility += 10; maturity += 10; reasons.push('官网明确公示联系人姓名') }
  if (/Sales|Key Account|Dyrektor|Manager|Executive/i.test(contact.title ?? '')) {
    maturity += 10
    reasons.push(`${contact.title} 符合采购/负责人角色`)
  }
  credibility = Math.min(credibility, 95)
  maturity = Math.min(maturity, 90)
  return { credibility, maturity, priority: Math.round(credibility * 0.6 + maturity * 0.4), reasons }
}

const sql = [
  'BEGIN;',
  // 来源：如实记成公开官网采集 + ZeroBounce 验证，不伪装成 Apollo 等付费数据源。
  `INSERT INTO "SearchSource" (id,"tenantId","providerId",operation,mode,status,"capturedAt","requestId",license) VALUES (
     ${q(storageId(SOURCE_ID))},${q(TENANT)},'public_site_harvest','contact_page_harvest','manual','completed',${q(NOW)},NULL,
     'Company details and email addresses transcribed from each company''s own public contact/Impressum page on 2026-09-17; every address verified via ZeroBounce /v2/validate (status=valid).')
   ON CONFLICT (id) DO NOTHING;`,
]

let leadCount = 0, contactCount = 0
for (const c of COMPANIES) {
  const companyId = `company-${c.slug}`
  sql.push(`INSERT INTO "Company" (id,"tenantId","dedupKey",name,"normalizedName",domain,website,phone,address,country,city,category,industry,"verificationStatus","verificationSource","verificationCheckedAt","sourceIds","createdAt","updatedAt")
 VALUES (${q(companyId)},${q(TENANT)},${q(`domain:${c.domain}`)},${q(c.name)},${q(norm(c.name))},${q(c.domain)},${q(`https://${c.domain}`)},${q(c.phone)},${q(c.address)},${q(c.country)},${q(c.city)},${q(c.category)},${q(c.industry)},'verified','zerobounce',${q(NOW)},'["${SOURCE_ID}"]'::jsonb,${q(NOW)},${q(NOW)})
 ON CONFLICT ("tenantId","dedupKey") DO UPDATE SET name=EXCLUDED.name,phone=EXCLUDED.phone,address=EXCLUDED.address,city=EXCLUDED.city,category=EXCLUDED.category,industry=EXCLUDED.industry,"verificationStatus"=EXCLUDED."verificationStatus","updatedAt"=EXCLUDED."updatedAt";`)

  sql.push(`INSERT INTO "CompanyDomain" (id,"tenantId","companyId",domain,"normalizedDomain","verificationStatus","verificationSource","verifiedAt","createdAt","updatedAt")
 VALUES (${q(`companydomain-${c.slug}`)},${q(TENANT)},${q(companyId)},${q(c.domain)},${q(c.domain)},'verified','zerobounce',${q(NOW)},${q(NOW)},${q(NOW)})
 ON CONFLICT (id) DO NOTHING;`)

  for (const ct of c.contacts) {
    const contactId = `contact-${c.slug}-${ct.slug}`
    const leadId = `lead-${c.slug}-${ct.slug}`
    const s = score(c, ct)
    contactCount += 1
    leadCount += 1
    // fullName 为 NOT NULL：没掌握姓名就写空串，由前端 contactDisplayName 降级显示邮箱，
    // 不写「待补全联系人」这类占位语——那正是之前被当成真名显示出去的那个 bug。
    sql.push(`INSERT INTO "Contact" (id,"tenantId","dedupKey","companyId","fullName",title,email,phone,"verificationStatus","verificationSource","verificationCheckedAt","emailVerifiedAt","sourceIds","createdAt","updatedAt")
 VALUES (${q(contactId)},${q(TENANT)},${q(`email:${ct.email.toLowerCase()}`)},${q(companyId)},${q(ct.name) === 'NULL' ? "''" : q(ct.name)},${q(ct.title)},${q(ct.email)},${q(ct.phone)},'verified','zerobounce',${q(NOW)},${q(NOW)},'["${SOURCE_ID}"]'::jsonb,${q(NOW)},${q(NOW)})
 ON CONFLICT ("tenantId","dedupKey") DO UPDATE SET "fullName"=EXCLUDED."fullName",title=EXCLUDED.title,phone=EXCLUDED.phone,"verificationStatus"=EXCLUDED."verificationStatus","emailVerifiedAt"=EXCLUDED."emailVerifiedAt","updatedAt"=EXCLUDED."updatedAt";`)

    sql.push(`INSERT INTO "Lead" (id,"tenantId","createdByUserId","dedupKey","companyId","contactId",stage,"sourceIds","evidenceIds",scores,"verificationStatus","squareStatus","createdAt","updatedAt")
 VALUES (${q(leadId)},${q(TENANT)},${q(USER)},${q(`${companyId}:${contactId}`)},${q(companyId)},${q(contactId)},'verified','["${SOURCE_ID}"]'::jsonb,'[]'::jsonb,${q(JSON.stringify(s))}::jsonb,'verified','LISTED',${q(NOW)},${q(NOW)})
 ON CONFLICT ("tenantId","dedupKey") DO UPDATE SET stage=EXCLUDED.stage,scores=EXCLUDED.scores,"verificationStatus"=EXCLUDED."verificationStatus","updatedAt"=EXCLUDED."updatedAt";`)

    // 客户库要看得见，靠的是 UserLeadRelation(ACTIVE)，不只是 createdByUserId。
    sql.push(`INSERT INTO "UserLeadRelation" (id,"tenantId","userId","leadId","relationType",status,version,"createdAt","updatedAt")
 VALUES (${q(`ulr-${c.slug}-${ct.slug}`)},${q(TENANT)},${q(USER)},${q(leadId)},'SEARCHED','ACTIVE',1,${q(NOW)},${q(NOW)})
 ON CONFLICT (id) DO NOTHING;`)

    // 邮箱级验证结论单独留痕，受众/活动页读的是这张表。
    sql.push(`INSERT INTO "VerificationResult" (id,"tenantId","leadId","providerId",channel,status,"sourceId","capturedAt")
 VALUES (${q(storageId(`verification-email-${leadId}`))},${q(TENANT)},${q(leadId)},'zerobounce','email','verified',${q(SOURCE_ID)},${q(NOW)})
 ON CONFLICT (id) DO NOTHING;`)
  }
}
sql.push('COMMIT;')

const url = readFileSync(path.join(ROOT, '.env'), 'utf8')
  .split('\n').find((l) => l.startsWith('DATABASE_URL='))?.slice('DATABASE_URL='.length).trim()
if (!url) throw new Error('DATABASE_URL not found in .env')
const m = /^postgresql:\/\/([^:]+):([^@]+)@([^:]+):(\d+)\//.exec(url)
if (!m) throw new Error('cannot parse DATABASE_URL')
const [, user, pass, host, port] = m

const script = sql.join('\n')
if (process.argv.includes('--print')) { console.log(script); process.exit(0) }

execFileSync('psql', ['-h', host, '-p', port, '-U', user, '-d', 'aivoya_web', '-v', 'ON_ERROR_STOP=1', '-q', '-f', '-'], {
  input: script,
  env: { ...process.env, PGPASSWORD: pass },
  stdio: ['pipe', 'inherit', 'inherit'],
})
console.log(`已写入 ${COMPANIES.length} 家公司 / ${contactCount} 个联系人 / ${leadCount} 条线索`)

// 回退（tenant=default）：
//   DELETE FROM "VerificationResult" WHERE "sourceId"='source-public-harvest-20260917';
//   DELETE FROM "UserLeadRelation" WHERE id LIKE 'ulr-%';
//   DELETE FROM "Lead" WHERE "sourceIds" @> '["source-public-harvest-20260917"]';
//   DELETE FROM "Contact" WHERE "sourceIds" @> '["source-public-harvest-20260917"]';
//   DELETE FROM "CompanyDomain" WHERE id LIKE 'companydomain-%';
//   DELETE FROM "Company" WHERE "sourceIds" @> '["source-public-harvest-20260917"]';
//   DELETE FROM "SearchSource" WHERE id='["default","source-public-harvest-20260917"]';
