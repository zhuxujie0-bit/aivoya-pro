#!/usr/bin/env node
// 把公开渠道采集到的真实买家数据写入本地 aivoya_web，供 localhost 端到端体验。
//
// 为什么需要它：本地库原先只有 7 条 Google Maps 抓来的本地商户（肉店、面包店、成人用品店），
// 没有域名、没有邮箱，所以「客户库 → 分组 → 受众 → 活动」这条链路在本地没有一条数据能真正走通。
//
// —— 数据形态：按「刚爬取下来」的原始状态导入，不预先贴标签 ——
// 铭哥定的口径：验证是用户在使用过程中自己触发的，不是数据自带的属性。所以凡属
// 系统机制产出的结论，这里一律留空，交给产品自己去填：
//   verificationStatus      全部 unknown（Company / Contact / Lead）
//   verificationSource      空
//   verificationCheckedAt   空
//   emailVerifiedAt         空
//   VerificationResult      不写入任何一行
//   Lead.stage              new
// 唯一保留的是 Lead.scores——本地既有的爬取数据（source-yx6s81 等）同样带分，说明打分发生在
// 搜索/采集阶段而非验证之后。但 reasons 里只写采集当时就能看到的事实，不写任何验证结论。
//
// —— 数据来源与边界（全部可复核，没有编造值）——
//   公司信息  取自各公司官网 Kontakt / Impressum / Contatti / Kontakty 页原文
//   邮箱      只用官网明文公示的地址，绝不按 firstname@domain 之类规则拼接
//   联系人    只在官网把「姓名 ↔ 邮箱」明确对应时才写姓名与职位；否则留空
//   缺失字段  官网没公示就留空——包括压根没找到邮箱的公司，它们照样入库（爬取常态）
//   industry  留空：那是归纳出来的分类，不是采集到的原文（与本地既有爬取数据一致）
//
// 行业选择依据：本地 SearchJob 历史里出现过「美国拉斯维加斯卖灭蚊器的厂商」，products 表为空，
// 说明没有既定买家画像。故统一取「虫害防治 / 防虫用品的海外进口批发商」——真实外贸品类，
// 且与该历史搜索词一致。
//
// 幂等：每次执行先清掉本 source 的旧数据再重灌。回退 SQL 见文件末尾。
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

// c: 公司 / d: 域名 / w: 官网(默认 https://域名) / co: 国家 / ci: 城市 / a: 地址 / p: 电话
// cat: 官网上的业务描述 / desc: 采集到的工商登记号 / k: 联系人 [邮箱, 姓名, 职位, 电话]
// 没采集到的一律省略。k 为空数组 = 只找到公司、没找到任何联系方式（爬取常态）。
const COMPANIES = [
  // ── 波兰 ──────────────────────────────────────────────────────────────
  { s: 'dezder', c: 'DEZ-DER sp. z o.o.', d: 'dezder.pl', co: 'Poland', ci: 'Borowie',
    a: 'ul. Łopacianka 62, 08-412 Borowie', p: '+48 25 685 01 01', desc: 'NIP 8262214539',
    cat: 'Hurtownia preparatów DDD', k: [
      ['dezder@dezder.pl'],
      ['iwona@dezder.pl', 'Iwona Wasąg', 'Key Account Manager', '+48 793 176 276'],
      ['marcin@dezder.pl', 'Marcin Depner', 'Dyrektor ds. E-commerce', '+48 503 033 393'],
      ['kw@dezder.pl', 'Karolina Wasilka', 'Account Manager', '+48 503 033 403'],
      ['wn@dezder.pl', 'Wanda Nakonieczna', 'Sales Executive', '+48 793 276 576'],
      ['wiola@dezder.pl', 'Wioleta Rogala', 'Sales Representative', '+48 503 033 153'],
      ['monika@dezder.pl', 'Monika Szymańska', 'Specjalista ds. E-commerce', '+48 608 123 608'],
      ['andrzej@dezder.pl', 'Andrzej Chełchowski', 'Sales Representative', '+48 503 033 703'],
      ['magazyn@dezder.pl', 'Rafał Rogowski', 'Logistic Manager', '+48 503 033 707'],
      ['ps@dezder.pl', 'Piotr Szeląg', 'Director of Pest Control', '+48 604 471 479'],
    ] },
  { s: 'ifarmer', c: 'iFarmer', d: 'ifarmer.pl', co: 'Poland', ci: 'Pińczyce',
    a: 'ul. Ogrodowa 41, 42-350 Pińczyce', p: '+48 605 677 468',
    cat: 'Hurtownia środków owadobójczych i gryzoniobójczych', k: [
      ['biuro@ifarmer.pl'], ['a.bereza@ifarmer.pl'], ['b.wnuk@ifarmer.pl'],
      ['d.szmal@ifarmer.pl'], ['m.szmal@ifarmer.pl'], ['p.dygas@ifarmer.pl'],
      ['sklepkozieglowy@ifarmer.pl'], ['sklepmyszkow@ifarmer.pl'],
    ] },
  { s: 'pesan', c: 'PESAN sp. z o.o. (DDD Hurtownia)', d: 'dddhurtownia.pl', co: 'Poland', ci: 'Drelów',
    a: 'Zahajki 40, 21-570 Drelów', p: '+48 83 371 68 98', desc: 'NIP 5372695946 · KRS 0001235058',
    cat: 'Hurtownia preparatów do dezynfekcji, dezynsekcji i deratyzacji',
    k: [['biuro@pesan.pl'], ['handel@pesan.pl']] },
  { s: 'insektpol', c: 'Insektpol', d: 'insektpol.pl', co: 'Poland', ci: 'Warszawa', p: '+48 505 177 654',
    cat: 'Dezynsekcja i deratyzacja', k: [
      ['biuro@insektpol.pl'], ['warszawa@insektpol.pl', '', '', '+48 505 177 654'],
      ['gdansk@insektpol.pl', '', '', '+48 538 431 077'], ['mragowo@insektpol.pl', '', '', '+48 533 331 215'],
      ['bydgoszcz@insektpol.pl'], ['elblag@insektpol.pl'], ['grudziadz@insektpol.pl'],
      ['lodz@insektpol.pl'], ['olsztyn@insektpol.pl'], ['poznan@insektpol.pl'], ['torun@insektpol.pl'],
    ] },
  { s: 'tedan', c: 'TEDAN sp. z o.o.', d: 'tedan.pl', co: 'Poland', ci: 'Babice Nowe',
    a: 'ul. Kameralna 38/1, 05-082 Babice Nowe', p: '+48 22 304 97 18', desc: 'NIP 1182224199',
    cat: 'Hurtownia i sklep ze środkami owadobójczymi', k: [['tedan@tedan.pl']] },
  { s: 'pryskanie', c: 'ERPOL (Pryskanie.pl)', d: 'pryskanie.pl', co: 'Poland', ci: 'Warszawa',
    a: 'al. Solidarności 113d, 00-140 Warszawa', p: '+48 510 558 588', cat: 'Usługi i sklep DDD',
    k: [['biuro@pryskanie.pl'], ['m.jasinski@pryskanie.pl', 'M. Jasiński']] },
  { s: 'pryskaj', c: 'Pryskaj.pl', d: 'pryskaj.pl', co: 'Poland', ci: 'Warszawa',
    a: 'al. Solidarności 113d, 00-140 Warszawa', p: '+48 22 846 15 83',
    cat: 'Sklep ze środkami owadobójczymi', k: [['sklep@pryskaj.pl']] },
  { s: 'dezder-eu', c: 'DEZ-DER — filia Warszawa', d: 'dezder.eu', co: 'Poland', ci: 'Warszawa',
    a: 'ul. Stanisława Kostki Potockiego 24C, 02-958 Warszawa', p: '+48 22 651 76 76',
    cat: 'Hurtownia artykułów do dezynsekcji i deratyzacji', k: [['wn@dezder.eu']] },
  { s: 'vespaddd', c: 'PHU Vespa DDD Wojciech Woźniak', d: 'vespaddd.com.pl', co: 'Poland', ci: 'Dobiegniew',
    a: 'Mierzęcin 45, 66-520 Dobiegniew', desc: 'NIP 5940007383',
    cat: 'Dystrybucja preparatów i urządzeń DDD',
    k: [['biuro@vespaddd.com.pl'], ['lukasz@vespaddd.com.pl']] },
  { s: 'midan', c: 'MIDAN PEST CONTROL', d: 'stopowadom.pl', co: 'Poland', ci: 'Warszawa',
    a: 'ul. Hery 25b/74, 01-497 Warszawa', p: '+48 506 270 305', cat: 'Sklep i usługi DDD',
    k: [['midan.uslugi@gmail.com']] },
  { s: 'agrohandel', c: 'AGRO-HANDEL', d: 'agro-handel.pl', co: 'Poland', ci: 'Sandomierz',
    a: 'ul. Przemysłowa 8, 27-600 Sandomierz', cat: 'Środki ochrony roślin',
    k: [['biuro@agro-handel.pl']] },
  { s: 'epak', c: 'EPAK', d: 'epak.com.pl', co: 'Poland', ci: 'Kalisz', p: '+48 62 501 75 60',
    cat: 'Usługi DDD', k: [['biuro@epak.com.pl']] },
  { s: 'hurtowniapest', c: 'Hurtownia PEST', d: 'hurtowniapest.pl', co: 'Poland',
    cat: 'Środki owadobójcze i produkty DDD dla profesjonalistów',
    k: [['zamowienia@hurtowniapest.pl']] },
  { s: 'dddprotect', c: 'DDD Protect', d: 'ddd-protect.pl', co: 'Poland',
    cat: 'Dezynfekcja, deratyzacja, dezynsekcja', k: [['kontakt@ddd-protect.pl']] },
  { s: 'hurtownia-ogrodnicza', c: 'Hurtownia Ogrodnicza', d: 'hurtownia-ogrodnicza.eu', co: 'Poland',
    cat: 'Hurtownia ogrodnicza — preparaty na owady', k: [['kontakt@hurtownia-ogrodnicza.eu']] },
  { s: 'sklepvaco', c: 'Sklep VACO', d: 'sklepvaco.pl', co: 'Poland',
    cat: 'Pułapki, lepy i lampy na owady', k: [] },
  { s: 'pestagon', c: 'Pestagon', d: 'pestagon.pl', co: 'Poland', cat: 'Dezynsekcja i deratyzacja', k: [] },
  // ── 捷克 ──────────────────────────────────────────────────────────────
  { s: 'deratiz', c: 'DERATIZ Pest Control s.r.o.', d: 'deratiz.cz', co: 'Czechia', ci: 'Praha',
    a: 'Na Valech 45/32, 160 00 Praha 6', p: '+420 732 555 991', desc: 'IČO 02836807',
    cat: 'Deratizace, dezinsekce a dezinfekce',
    k: [['deratiz@deratiz.cz', '', '', '+420 732 555 991']] },
  { s: 'dddservis', c: 'DDD Servis spol. s r.o.', d: 'dddeshop.cz', co: 'Czechia', ci: 'Praha',
    a: 'Libušská 313/104, 142 00 Praha 4 – Písnice', p: '+420 603 196 604',
    cat: 'Přípravky na hubení škůdců — velkoobchod', k: [['info.dddservis@pestcontrol.cz']] },
  { s: 'krejsashop', c: 'Krejsashop.cz', d: 'krejsashop.cz', co: 'Czechia', p: '+420 777 586 042',
    cat: 'Přípravky na hubení škůdců', k: [['info@krejsashop.cz'], ['jindrich@seznam.cz']] },
  { s: 'bovram', c: 'Bovram', d: 'bovram.cz', co: 'Czechia', cat: 'Dezinsekce a dezinfekce',
    k: [['info@bovram.cz']] },
  { s: 'deratek', c: 'Deratek', d: 'deratek.cz', co: 'Czechia', ci: 'Praha', p: '+420 777 503 370',
    cat: 'Deratizace a hubení škůdců', k: [['info@deratek.cz']] },
  { s: 'derapro', c: 'Dera-Pro', d: 'dera-pro.cz', co: 'Czechia', ci: 'Praha', p: '+420 724 123 321',
    cat: 'Dezinsekce — hubení hmyzu', k: [['info@dera-pro.cz']] },
  { s: 'hgs', c: 'HGS', d: 'hgs.cz', co: 'Czechia', cat: 'Hubení škůdců a dezinfekce',
    k: [['info@hgs.cz']] },
  { s: 'dddsos', c: 'DDDSOS', d: 'dddsos.cz', co: 'Czechia',
    cat: 'Deratizace, dezinsekce, dezinfekce', k: [] },
  // ── 德国 ──────────────────────────────────────────────────────────────
  { s: 'epmhandel', c: 'EPM Handels GmbH', d: 'epmhandel.de', co: 'Germany', ci: 'Mülheim an der Ruhr',
    a: 'An der Seilfahrt 30, Mülheim an der Ruhr', p: '+49 208 37739770',
    desc: 'Geschäftsführer: Esra Michels, Patrick Michels',
    cat: 'Großhandel für Schädlingsbekämpfungsmittel', k: [['info@epmhandel.de']] },
  { s: 'gruss', c: 'Gruß Hygiene GmbH', d: 'gruss.de', co: 'Germany', ci: 'Ahrensburg',
    a: 'Gorch-Fock-Straße 2, Ahrensburg', p: '+49 4102 7782220',
    desc: 'Geschäftsführer: Mathias Gruß',
    cat: 'Profi-Shop für Schädlingsbekämpfung, Reinigung und Hygiene', k: [['shop@gruss.de']] },
  { s: 'insektenschutz-kerpen', c: 'Insekten-Schutz-Kerpen', d: 'insektenschutz-kerpen.de',
    co: 'Germany', ci: 'Bremen', a: 'Fritz-Thiele-Straße 3, 28279 Bremen', p: '+49 221 65051344',
    desc: 'Vertretungsberechtigter: Emanuel Stojku', cat: 'Insektenschutz',
    k: [['iskerpen@yahoo.de'], ['info@mckill.de'], ['info@mckill-koeln.de']] },
  { s: 'schapergmbh', c: 'Schaper GmbH', d: 'schapergmbh.de', co: 'Germany',
    cat: 'Schädlingsbekämpfung und Werteschutz', k: [['info@schapergmbh.de']] },
  { s: 'ihrkammerjaeger', c: 'Ihr Kammerjäger', d: 'ihrkammerjaeger.de', co: 'Germany',
    cat: 'Schädlingsbekämpfung für Einzel- und Großhandel',
    k: [['info@ihrkammerjaeger.de'], ['kontakt@ihrkammerjaeger.de']] },
  { s: 'apex', c: 'APEX Schädlingsbekämpfung', d: 'apex-schaedlingsbekaempfung.de', co: 'Germany',
    p: '+49 800 240 66 66', cat: 'Herstellung und Großhandel von Schädlingsbekämpfungsmitteln', k: [] },
  { s: 'biogents', c: 'Biogents AG', d: 'biogents.com', co: 'Germany', ci: 'Regensburg',
    cat: 'Hersteller von Mückenfallen', k: [] },
  { s: 'pestsystems', c: 'Pest Systems', d: 'pestsystems.de', co: 'Germany', ci: 'Hannover',
    cat: 'Distributor und Großhändler für Vogelabwehr', k: [] },
  { s: 'destra', c: 'DESTRA Shop', d: 'destra-shop.de', co: 'Germany',
    cat: 'Fachhandel für Schädlingsbekämpfungsmittel und Insektizide', k: [] },
  { s: 'profitox', c: 'Profitox', d: 'profitox.de', co: 'Germany', ci: 'Krefeld',
    desc: 'Geschäftsführer: Jörg Jurascheck, Ingo Ritzrow', cat: 'Schädlingsbekämpfung', k: [] },
  // ── 英国 ──────────────────────────────────────────────────────────────
  { s: 'pestfix', c: 'PestFix', d: 'pestfix.co.uk', co: 'United Kingdom', ci: 'Worthing',
    p: '+44 1903 538488', cat: 'Professional pest control supplies', k: [['sales@pestfix.co.uk']] },
  { s: 'tonymitchell', c: 'Tony Mitchell Ltd', d: 'tonymitchell.co.uk', co: 'United Kingdom',
    cat: 'Wholesaler of vermin and pest control', k: [['info@tonymitchell.co.uk']] },
  { s: 'dgigroup', c: 'DGI UK Group Ltd', d: 'dgigroup.uk', co: 'United Kingdom',
    cat: 'Wholesale supplier of pest control products', k: [['admin@dgigroup.uk']] },
  { s: 'gemimports', c: 'Gem Imports Ltd', d: 'gem-imports.co.uk', co: 'United Kingdom',
    cat: 'Wholesale garden pest control', k: [['customerservice@gem-imports.co.uk']] },
  { s: 'mxwholesale', c: 'MX Wholesale', d: 'mxwholesale.co.uk', co: 'United Kingdom', ci: 'Leicester',
    p: '+44 116 2544988', cat: 'Pest control wholesale — pound lines', k: [['cs@mxwholesale.co.uk']] },
  { s: 'barrettineenv', c: 'Barrettine Environmental Health', d: 'barrettineenv.co.uk',
    co: 'United Kingdom', ci: 'Bristol', cat: 'Pest control supplier and manufacturer', k: [] },
  { s: 'sterlingventures', c: 'Sterling Ventures', d: 'sterlingventures.co.uk', co: 'United Kingdom',
    cat: 'Importer, wholesaler and cash & carry of pest control products', k: [] },
  { s: 'rysons', c: 'Rysons', d: 'rysons.com', co: 'United Kingdom',
    cat: 'Wholesale pest control at trade prices', k: [] },
  { s: 'astroimports', c: 'Astro Imports', d: 'astroimports.co.uk', co: 'United Kingdom',
    cat: 'Wholesale pest control', k: [] },
  { s: 'poundwholesale', c: 'Pound Wholesale', d: 'poundwholesale.co.uk', co: 'United Kingdom',
    cat: 'Wholesale household pest control supplies', k: [] },
  // ── 荷兰 ──────────────────────────────────────────────────────────────
  { s: 'luvifem', c: 'Luvifem', d: 'luvifem.nl', co: 'Netherlands', ci: 'Best',
    a: 'Spoorstraat 6, Best', p: '+31 85 00 47 317', cat: 'Horren en insectenhorren',
    k: [['info@luvifem.nl']] },
  { s: 'deconet', c: 'Deconet', d: 'deconet.eu', co: 'Netherlands',
    cat: 'Groothandel in moskietennetten', k: [['info@deconet.eu']] },
  { s: 'pestinext', c: 'Pestinext', d: 'pestinext.com', co: 'Netherlands',
    cat: 'Groothandel ongediertebestrijding en preventie', k: [['info@pestinext.com']] },
  { s: 'dierplagenshop', c: 'Dierplagenshop', d: 'dierplagenshop.nl', co: 'Netherlands',
    cat: 'Webshop ongediertebestrijding', k: [['info@dierplagenshop.nl']] },
  { s: 'pestprotection', c: 'Pest Protection', d: 'pestprotection.nl', co: 'Netherlands',
    cat: 'Toeleverancier ongediertebestrijding', k: [['info@pestprotection.nl']] },
  { s: 'ongedierteproducten', c: 'OngedierteProducten.nl', d: 'ongedierteproducten.nl',
    co: 'Netherlands', cat: 'Ongediertebestrijdingsproducten', k: [['info@ongedierteproducten.nl']] },
  { s: 'ongediertewinkel', c: 'Ongediertewinkel', d: 'ongediertewinkel.nl', co: 'Netherlands',
    cat: 'Ongediertebestrijding — zakelijk en particulier', k: [] },
  { s: 'hygieneshop', c: 'Hygiene-shop.nl', d: 'hygiene-shop.nl', co: 'Netherlands',
    cat: 'Professionele vliegenvangers en UV-lampen', k: [] },
  { s: 'grasengroen', c: 'Gras&GroenWinkel', d: 'grasengroenwinkel.nl', co: 'Netherlands',
    cat: 'Ecologische insectenbestrijding', k: [] },
  // ── 意大利 ────────────────────────────────────────────────────────────
  { s: 'paolomuratori', c: 'Paolo Muratori', d: 'paolomuratori.com', co: 'Italy', ci: 'Pesaro',
    a: 'Via Toscana 87, 61122 Pesaro (PU)', p: '+39 0721 453344', desc: 'P.IVA 02703620415',
    cat: 'Disinfestanti e derattizzanti professionali',
    k: [['info@paolomuratori.com'], ['servizioclienti@paolomuratori.com', '', '', '+39 0721 453344']] },
  { s: 'servizipid', c: 'Servizi PID', d: 'servizipid.it', co: 'Italy', ci: 'Matino',
    a: 'via Kennedy 67, 73046 Matino (LE)', p: '+39 0836 1902227',
    cat: 'Prodotti per disinfestazione a prezzi da ingrosso',
    k: [['servizipid@gmail.com', '', '', '+39 338 2357441']] },
  { s: 'unikem', c: 'Unikem (Ingrosso Pulizie)', d: 'unikem.it', co: 'Italy',
    cat: 'Ingrosso disinfestanti professionali', k: [['info@unikem.it']] },
  { s: 'farmaciagricola', c: 'Farmacia Agricola', d: 'farmaciagricola.com', co: 'Italy',
    cat: 'Insetticidi per ambiente', k: [['info@farmaciagricola.com']] },
  { s: 'hygienesystem', c: 'Hygiene System', d: 'hygienesystem.it', co: 'Italy',
    cat: 'Prodotti per la disinfestazione di zanzare e mosche', k: [] },
  { s: 'mosquitoweb', c: 'MosquitoWeb', d: 'mosquitoweb.it', co: 'Italy',
    cat: 'Insetticidi per zanzare e infestanti', k: [] },
  { s: 'gardenhome', c: 'GardenHome', d: 'gardenhome.it', co: 'Italy',
    cat: 'Prodotti disinfestazione zanzare e mosche', k: [] },
  { s: 'igienealtuoservizio', c: 'Igiene al tuo Servizio', d: 'igienealtuoservizio.it', co: 'Italy',
    cat: 'Insetticidi e disinfestazione', k: [] },
  // ── 西班牙 ────────────────────────────────────────────────────────────
  { s: 'killgerm-iberia', c: 'Killgerm Iberia', d: 'killgerm.com', co: 'Spain',
    cat: 'Mayorista de control de plagas', k: [['killgerm.iberia@killgerm.com']] },
  { s: 'ensystex', c: 'Ensystex España', d: 'ensystex.es', co: 'Spain',
    cat: 'Venta de productos de control de plagas para profesionales', k: [['info@ensystex.es']] },
  { s: 'agroquimicabalear', c: 'Agroquímica Balear', d: 'agroquimicabalear.com', co: 'Spain',
    cat: 'Tienda de insecticidas y trampas', k: [['web@agroquimicabalear.com']] },
  // ── 瑞典 ──────────────────────────────────────────────────────────────
  { s: 'myggfri', c: 'Myggfri.nu (3wShop AB)', d: 'myggfri.nu', co: 'Sweden', ci: 'Mölndal',
    a: 'Göteborgsvägen 89, 431 30 Mölndal', p: '+46 31 788 16 30',
    cat: 'Myggfällor och insektsskydd', k: [['kundservice@myggfri.nu', '', '', '+46 31 788 16 30']] },
  { s: 'mosquito-traps', c: 'Mosquito-traps.eu', d: 'mosquito-traps.eu', co: 'Sweden',
    cat: 'Europas specialistbutik för myggfällor', k: [['contact@mosquito-traps.eu']] },
  { s: 'acreto', c: 'Acreto (Myggjävlar.se)', d: 'acreto.se', co: 'Sweden',
    cat: 'Myggskydd och myggfällor', k: [['order@acreto.se'], ['support@acreto.se']] },
  { s: 'tingstad', c: 'Tingstad', d: 'tingstad.se', co: 'Sweden',
    cat: 'Storgrossist — insektsfällor för restaurang och butik', k: [['kontakt@tingstad.se']] },
  { s: 'soveco', c: 'Soveco (Skadedjursfritt.nu)', d: 'soveco.se', co: 'Sweden',
    cat: 'Skrämmor, fällor och myggfångare', k: [['hello@soveco.se']] },
  { s: 'skadedjursbutiken', c: 'Skadedjursbutiken.se', d: 'skadedjursbutiken.se', co: 'Sweden',
    cat: 'Myggprodukter och myggfällor', k: [] },
  { s: 'stick', c: 'Stick.se', d: 'stick.se', co: 'Sweden',
    cat: 'Myggfångare och myggmedel', k: [] },
  { s: 'skyddsexperten', c: 'SkyddsExperten.se', d: 'skyddsexperten.se', co: 'Sweden',
    cat: 'Myggnät, UV-fällor och getingfällor', k: [] },
]

const q = (v) => (v === null || v === undefined || v === '' ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`)
const norm = (v) => v.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\s+/g, ' ').trim()
const storageId = (id) => JSON.stringify([TENANT, id])

/**
 * 采集阶段的打分：只用「这一刻在页面上看得到什么」，不含任何验证结论。
 * 量级对齐本地既有爬取数据（credibility 24–61 / maturity 32–39）。
 */
function score(co, k) {
  const reasons = ['业务与搜索行业相关']
  let credibility = 24, maturity = 32
  if (co.d) { credibility += 14; reasons.push('官网/域名已找到') }
  if (k?.[0]) { credibility += 10; maturity += 4; reasons.push('已找到采购相关联系人邮箱') }
  if (co.p || k?.[3]) { credibility += 5; reasons.push('公开电话可用于电话或 WhatsApp 复核') }
  if (k?.[1]) { credibility += 8; maturity += 3; reasons.push('官网明确公示联系人姓名') }
  if (k?.[2]) { maturity += 10; reasons.push(`${k[2]} 符合采购/负责人角色`) }
  return {
    credibility: Math.min(credibility, 95),
    maturity: Math.min(maturity, 90),
    priority: Math.round(Math.min(credibility, 95) * 0.6 + Math.min(maturity, 90) * 0.4),
    reasons,
  }
}

const sql = [
  'BEGIN;',
  // 幂等：先清掉本 source 的旧行，避免上一版遗留的「已验证」标记留在库里
  `DELETE FROM "VerificationResult" WHERE "tenantId"=${q(TENANT)} AND "sourceId"=${q(SOURCE_ID)};`,
  `DELETE FROM "UserLeadRelation" WHERE "tenantId"=${q(TENANT)} AND "leadId" IN (SELECT id FROM "Lead" WHERE "sourceIds" @> '["${SOURCE_ID}"]'::jsonb);`,
  `DELETE FROM "Lead" WHERE "tenantId"=${q(TENANT)} AND "sourceIds" @> '["${SOURCE_ID}"]'::jsonb;`,
  `DELETE FROM "Contact" WHERE "tenantId"=${q(TENANT)} AND "sourceIds" @> '["${SOURCE_ID}"]'::jsonb;`,
  `DELETE FROM "CompanyDomain" WHERE "tenantId"=${q(TENANT)} AND "companyId" IN (SELECT id FROM "Company" WHERE "sourceIds" @> '["${SOURCE_ID}"]'::jsonb);`,
  `DELETE FROM "Company" WHERE "tenantId"=${q(TENANT)} AND "sourceIds" @> '["${SOURCE_ID}"]'::jsonb;`,
  // 来源如实记成公开官网采集，不伪装成 Apollo 等付费数据源
  `INSERT INTO "SearchSource" (id,"tenantId","providerId",operation,mode,status,"capturedAt","requestId",license) VALUES (
     ${q(storageId(SOURCE_ID))},${q(TENANT)},'public_site_harvest','contact_page_harvest','manual','completed',${q(NOW)},NULL,
     'Company details and email addresses transcribed from each company''s own public contact/Impressum page on 2026-09-17. Imported in raw as-harvested state: no verification performed, all verification fields left empty.')
   ON CONFLICT (id) DO UPDATE SET license=EXCLUDED.license;`,
]

let companyCount = 0, contactCount = 0, leadCount = 0
for (const co of COMPANIES) {
  const companyId = `company-${co.s}`
  companyCount += 1
  // verificationStatus 走 schema 默认的 unknown；source / checkedAt 留空——采集时没验证过
  sql.push(`INSERT INTO "Company" (id,"tenantId","dedupKey",name,"normalizedName",domain,website,phone,address,country,city,category,description,"sourceIds","createdAt","updatedAt")
 VALUES (${q(companyId)},${q(TENANT)},${q(`domain:${co.d}`)},${q(co.c)},${q(norm(co.c))},${q(co.d)},${q(co.w ?? `https://${co.d}`)},${q(co.p)},${q(co.a)},${q(co.co)},${q(co.ci)},${q(co.cat)},${q(co.desc)},'["${SOURCE_ID}"]'::jsonb,${q(NOW)},${q(NOW)});`)

  sql.push(`INSERT INTO "CompanyDomain" (id,"tenantId","companyId",domain,"normalizedDomain","createdAt","updatedAt")
 VALUES (${q(`companydomain-${co.s}`)},${q(TENANT)},${q(companyId)},${q(co.d)},${q(co.d)},${q(NOW)},${q(NOW)});`)

  // 一个联系人都没采到时，仍然建一条只挂公司的线索（爬取常态，与本地既有数据同形）
  const entries = co.k.length ? co.k : [null]
  for (let i = 0; i < entries.length; i += 1) {
    const k = entries[i]
    const s = score(co, k)
    let contactId = null
    if (k) {
      contactId = `contact-${co.s}-${i}`
      contactCount += 1
      // fullName NOT NULL：没采到姓名就写空串，由前端 contactDisplayName 降级显示邮箱，
      // 不写「待补全联系人」这类占位语。验证字段全部留空。
      sql.push(`INSERT INTO "Contact" (id,"tenantId","dedupKey","companyId","fullName",title,email,phone,"sourceIds","createdAt","updatedAt")
 VALUES (${q(contactId)},${q(TENANT)},${q(`email:${k[0].toLowerCase()}`)},${q(companyId)},${k[1] ? q(k[1]) : "''"},${q(k[2])},${q(k[0])},${q(k[3])},'["${SOURCE_ID}"]'::jsonb,${q(NOW)},${q(NOW)});`)
    }
    const leadId = `lead-${co.s}-${k ? i : 'company'}`
    leadCount += 1
    // stage=new、verificationStatus 走默认 unknown：等用户在产品里自己发起验证再变
    sql.push(`INSERT INTO "Lead" (id,"tenantId","createdByUserId","dedupKey","companyId","contactId",stage,"sourceIds","evidenceIds",scores,"squareStatus","createdAt","updatedAt")
 VALUES (${q(leadId)},${q(TENANT)},${q(USER)},${q(`${companyId}:${contactId ?? 'company'}`)},${q(companyId)},${q(contactId)},'new','["${SOURCE_ID}"]'::jsonb,'[]'::jsonb,${q(JSON.stringify(s))}::jsonb,'LISTED',${q(NOW)},${q(NOW)});`)

    // 客户库要看得见，靠的是 UserLeadRelation(ACTIVE)，不只是 createdByUserId
    sql.push(`INSERT INTO "UserLeadRelation" (id,"tenantId","userId","leadId","relationType",status,version,"createdAt","updatedAt")
 VALUES (${q(`ulr-${co.s}-${k ? i : 'company'}`)},${q(TENANT)},${q(USER)},${q(leadId)},'SEARCHED','ACTIVE',1,${q(NOW)},${q(NOW)});`)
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
console.log(`已写入 ${companyCount} 家公司 / ${contactCount} 个联系人 / ${leadCount} 条线索（原始状态，未做任何验证标记）`)

// 回退（tenant=default）：
//   DELETE FROM "UserLeadRelation" WHERE "leadId" IN (SELECT id FROM "Lead" WHERE "sourceIds" @> '["source-public-harvest-20260917"]');
//   DELETE FROM "Lead" WHERE "sourceIds" @> '["source-public-harvest-20260917"]';
//   DELETE FROM "Contact" WHERE "sourceIds" @> '["source-public-harvest-20260917"]';
//   DELETE FROM "CompanyDomain" WHERE "companyId" IN (SELECT id FROM "Company" WHERE "sourceIds" @> '["source-public-harvest-20260917"]');
//   DELETE FROM "Company" WHERE "sourceIds" @> '["source-public-harvest-20260917"]';
//   DELETE FROM "SearchSource" WHERE id='["default","source-public-harvest-20260917"]';
