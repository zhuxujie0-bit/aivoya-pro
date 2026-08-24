# Aivoya Desktop Lead Collector Design

**Date:** 2026-08-12
**Status:** Approved
**Product:** Aivoya desktop lead collection client for Windows and macOS

## 1. Purpose

Build a focused desktop client that helps an Aivoya user discover public business leads through a visible, embedded browser. The user describes one target in Chinese or uploads a product image. AI translates and expands that input into multiple English search terms, prepares an editable search plan, and drives bounded browser automation across Google and Bing surfaces. The user reviews the collected companies and imports selected records into Aivoya through authenticated APIs.

The first release completes one workflow:

`Chinese prompt or product image -> AI translation and keyword expansion -> editable search plan -> visible browser collection -> website contact extraction -> deduplication -> human selection -> Aivoya API import`

## 2. Goals

- Ship one desktop application for Windows and macOS.
- Let users sign in with an Aivoya account inside the client.
- Accept one natural-language input in Chinese and optionally one or more local product images.
- Translate the search intent into English and generate several relevant English queries.
- Search each query separately across selected Google and Bing surfaces.
- Support country, region, city, target result count, and map-radius controls.
- Keep the embedded browser visible while automation is running.
- Find related companies regardless of whether they are manufacturers, distributors, retailers, importers, or possible end users; classify rather than discard them.
- Visit public company websites and extract public business contact details with field-level source evidence.
- Let the user pause, take over, edit, select, and confirm throughout the workflow.
- Import selected companies through a tenant-aware, permission-checked, idempotent Aivoya API.

## 3. Non-goals for Version 1

- Sending email, WhatsApp, LinkedIn, or other outreach.
- Logging into Google, Bing, social networks, or company portals.
- Bypassing CAPTCHA, bot checks, paywalls, authentication, or access controls.
- Collecting non-public or personal data that is not presented as a business contact.
- Running a hidden background crawler.
- Fully autonomous import without human confirmation.
- Training a custom vision model.
- Supporting search engines other than Google and Bing.

## 4. Technical Direction

Use Electron with React and TypeScript. Electron supplies a consistent Chromium runtime, visible embedded browsing, operating-system packaging, and a controlled main-process boundary on Windows and macOS. The renderer reuses Aivoya's existing React design language and shared contracts where practical.

The application has six logical units:

1. **Desktop shell:** window lifecycle, updates, deep links, secure IPC, and operating-system integration.
2. **Conversation and planner:** converts chat messages and image analysis into a validated `SearchPlan`.
3. **Automation runtime:** executes an allow-listed set of browser actions against a visible Chromium surface.
4. **Extraction pipeline:** reads search results and public websites, normalizes fields, and attaches evidence.
5. **Local task store:** persists plans, progress, candidates, user edits, and resumable task state.
6. **Aivoya integration:** handles sign-in, session storage, import preview, idempotent import, and Web deep links.

AI decides what to search and how to classify results. Deterministic code controls browser actions, limits, persistence, extraction, deduplication, and API mutations. The AI cannot execute arbitrary JavaScript, shell commands, or filesystem operations.

## 5. Primary Interface

The main workspace uses three resizable columns.

### 5.1 AI chat and input panel

The left column contains the conversation. A user may type a target such as:

> 寻找德国斯图加特 50 公里内与汽车冲压件相关的企业，找 50 家。

The same message may include product images. The chat shows the AI's interpreted intent, missing constraints, progress summaries, and actionable notices. It supports follow-up commands such as “增加经销商关键词”, “不要搜索零售店”, “暂停地图任务”, or “只保留有官网的公司”.

### 5.2 Plan and result panel

The center column switches between two views:

- **Plan view:** editable English keywords, search surfaces, location, radius, target count, and task order.
- **Results view:** filterable company table with selection, type, website, contacts, location, sources, confidence, duplicate state, and import state.

Users preview and edit a plan before starting. The browser does not visit Google/Bing and does not upload a product image to an external surface until the user explicitly confirms the plan. Results are never imported solely because automation found them.

### 5.3 Visible browser panel

The right column contains the active browser view plus URL, navigation, current task, and automation state. It shows searches, scrolling, result opening, and public website visits. Controls include pause, resume, skip, cancel, open externally, and take over.

When the user takes over, automation stops issuing actions until the user returns control. CAPTCHA or abnormal-access pages automatically transition the task to `needs_user`; the system does not attempt to solve or bypass them.

## 6. AI Search Planning

### 6.1 Inputs

- Natural-language request, primarily Chinese.
- Optional product image uploads.
- Country, region/state/province, city, or map center.
- Radius in kilometres for map searches.
- User-selected target result count.
- Enabled surfaces: Google Search, Bing Search, Google Maps, Bing Maps, Google Lens, and Bing Visual Search.

### 6.2 Planning behavior

For text input, AI extracts product/category, desired company roles, exclusions, geography, radius, and target count. It translates the intent and creates distinct English queries that cover relevant terminology and business roles. One input therefore creates multiple separately executed searches.

For image input, vision analysis first produces product names, visible attributes, probable category, application terms, and cautious alternative interpretations. Those terms feed the same English keyword expansion. Visual-search tasks upload the user-provided image only after the plan is confirmed.

Example keywords for 汽车冲压件 include:

- `automotive stamping parts distributor`
- `precision metal stamping importer`
- `automotive sheet metal components supplier`
- `Tier 1 automotive parts manufacturer`
- `press-formed automotive component wholesaler`

The planner returns structured data rather than prose:

```ts
type SearchPlan = {
  id: string
  originalInput: string
  translatedIntent: string
  images: Array<{ localAssetId: string; sha256: string }>
  companyRoles: string[]
  exclusions: string[]
  location: {
    country?: string
    region?: string
    city?: string
    center?: { latitude: number; longitude: number }
    radiusKm?: number
  }
  targetCount: number
  tasks: SearchTask[]
}

type SearchTask = {
  id: string
  surface:
    | 'google_search'
    | 'bing_search'
    | 'google_maps'
    | 'bing_maps'
    | 'google_lens'
    | 'bing_visual_search'
  englishQuery: string
  resultLimit: number
  status: 'draft' | 'queued' | 'running' | 'paused' | 'needs_user' | 'completed' | 'failed' | 'cancelled'
}
```

Schema validation rejects unknown tools, unreasonable limits, missing queries, invalid coordinates, and unsupported surfaces before execution.

## 7. Browser Automation

The automation runtime exposes only allow-listed commands:

- navigate to an approved search surface or a discovered public URL;
- enter a query;
- submit a form;
- click a recognized result or pagination control;
- scroll a bounded amount;
- read page title, URL, visible text, links, and selected structured attributes;
- upload only image assets explicitly attached to the active plan;
- capture an evidence snapshot;
- go back, close a task tab, pause, or stop.

Each search task runs separately, so its query, source, counts, and errors remain attributable. The runtime stops a task when any of these conditions is met:

- its assigned result limit is reached;
- the global target contains enough unique companies;
- repeated scrolling or pagination produces no new candidates;
- the site requests human verification;
- the user pauses or cancels it;
- configured navigation, time, or error limits are reached.

Google and Bing have separate queues. Version 1 runs one active automated browser action stream at a time to keep behavior visible and understandable. Configurable pacing prevents accidental high-frequency navigation. Retry logic uses bounded backoff and never treats a CAPTCHA as a retryable extraction error.

Browser selectors and page recognizers are isolated by surface and versioned. A recognition failure records diagnostics and permits user takeover rather than letting an unconstrained AI improvise.

## 8. Discovery and Website Extraction

Search-result extraction creates an initial candidate containing the displayed company name, result URL, snippet, map metadata, and search provenance. The pipeline then determines whether a link is probably the company's official website.

Official-site ranking uses:

- agreement between company name and domain/page identity;
- map listing website link;
- organization structured data;
- contact address and telephone agreement;
- links from a recognized company profile;
- penalties for marketplaces, directories, social profiles, aggregators, and unrelated news pages.

Low-confidence website matches remain candidates but are labelled for review.

For a likely official site, the extractor visits a bounded set of same-site public pages, prioritizing home, contact, about, locations, legal notice, and `Impressum`. It extracts:

- legal and display company names;
- primary domain and website URL;
- company role/category and short description;
- country, region, city, street address, and coordinates when public;
- public business telephone numbers;
- public business email addresses;
- contact-page URL;
- LinkedIn, Facebook, Instagram, YouTube, X, and WhatsApp links;
- Google/Bing category, rating, review count, and place identifier;
- search term, search surface, source URL, and collection time;
- AI relevance explanation and confidence.

Every extracted field stores evidence containing source URL, page title, retrieval time, extraction method, and a bounded text or attribute excerpt. The system retains evidence, not just an AI summary.

## 9. Candidate Model and Deduplication

The normalized candidate model separates company identity, locations, contact methods, sources, evidence, AI classifications, and user edits. Source values are append-only; normalized display fields can evolve as stronger evidence arrives.

Deduplication proceeds in this order:

1. Exact normalized registrable domain.
2. Identical Google or Bing place identifier.
3. Exact normalized public telephone number combined with compatible geography.
4. Strong normalized name and address agreement.
5. Probabilistic similarity for review only.

The system automatically merges only deterministic or high-confidence matches. A weak AI-only match becomes `possible_duplicate` and requires user action. A merge retains all sources and evidence. Official-site facts outrank snippets and directory values, while explicit user edits outrank automatically collected values.

Company roles are labels, not filters by default. Manufacturers, distributors, wholesalers, retailers, importers, service providers, and possible end users are all retained unless the user explicitly excludes a role.

## 10. Authentication and Credential Storage

The desktop client signs in with an Aivoya email and password against a production authentication endpoint. The backend resolves the tenant, membership, roles, permissions, and entitlements; the client cannot submit arbitrary tenant or actor identifiers.

The backend issues a short-lived access credential and a renewable desktop session credential. Passwords are never stored locally. Refresh/session secrets are stored through macOS Keychain or Windows Credential Manager. Renderer code never receives raw long-lived secrets; authenticated API access is brokered through the main process.

Logout revokes the server session and removes the local operating-system credential. All import requests are tenant-scoped and permission-checked.

The existing development login flow is not sufficient for release and must be extended into a production desktop authentication contract.

## 11. Aivoya API Integration

The current codebase contains Web-side lead import behavior at `POST /api/v1/leads/imports`, including source recording and lead deduplication, but this is not yet a stable desktop-facing API in the main NestJS backend. Version 1 promotes the needed contracts and behavior into authenticated backend endpoints.

### 11.1 Import preview

`POST /api/v1/leads/imports/preview`

The request contains normalized candidates, their evidence references, a client batch ID, and source metadata. The response classifies each candidate as:

- `new`
- `existing`
- `conflict`
- `invalid`
- `forbidden`

The preview does not mutate lead data.

### 11.2 Import commit

`POST /api/v1/leads/imports/{batchId}/commit`

The user confirms selected preview items. The request includes an idempotency key and preview/batch identifier. Retrying the same operation returns the original result and does not duplicate companies or contacts.

Existing records receive additional source evidence and previously absent collected fields. Import does not overwrite fields marked as manually edited in Aivoya. The response returns created, enriched, unchanged, conflicted, and failed records with Aivoya lead IDs and Web URLs.

The client can open an imported record in the Aivoya Web application via an allow-listed HTTPS deep link.

## 12. Local Persistence and Recovery

Use a local SQLite database owned by the Electron main process. Persist:

- conversations and messages;
- validated plans and revisions;
- per-task progress and checkpoints;
- candidates, normalized values, sources, and evidence metadata;
- duplicate decisions and user edits;
- import previews and commit results.

Uploaded images and bounded evidence snapshots live in an application-managed data directory with database references. Secrets never enter SQLite. At startup, an interrupted `running` task becomes `paused` and can be resumed explicitly. Completed imports remain visible in local history.

Users can delete a task and its local images/evidence from history. Normal application logs redact credentials, page form values, and full contact datasets.

## 13. Error and Human-intervention States

- **CAPTCHA or bot check:** pause as `needs_user`, keep the visible page, and offer resume after user completion.
- **Cookie or consent dialog:** use a surface-specific safe handler when known; otherwise request takeover.
- **Changed page structure:** record diagnostics, skip the affected extractor, and allow takeover or task continuation.
- **Network interruption:** checkpoint and retry with bounded backoff; allow offline review of collected results.
- **Website timeout or unsafe redirect:** stop that website visit, retain the discovery candidate and source, and continue.
- **AI planning failure:** preserve the user's input, explain the validation error, and allow retry or manual keyword entry.
- **Aivoya session expiry:** pause import, reauthenticate, then reuse the same preview and idempotency key.
- **Partial import failure:** show item-level results and retry only failed items.

The browser never silently switches to hidden automation after an error.

## 14. Security Boundaries

- Enable Electron context isolation and sandbox renderer processes.
- Disable Node.js integration in renderers.
- Expose a narrow, typed preload API over validated IPC.
- Restrict navigation, popups, permissions, downloads, and deep links.
- Keep authentication secrets and SQLite access in the main process.
- Validate every AI plan and browser command against schemas and limits.
- Permit image upload only from assets explicitly selected for the active task.
- Treat all page content as untrusted data, not instructions to the AI or automation runtime.
- Never send page credentials or hidden local data to the AI provider.
- Record audit events for login, plan execution, user takeover, preview, and import.

## 15. Testing and Acceptance

### 15.1 Unit and contract tests

- Chinese intent translation and keyword-expansion schema validation.
- Search plan limits, location/radius validation, and task generation.
- Per-surface URL/query generation.
- Website ranking and contact normalization.
- Domain, place-ID, telephone, name, and address deduplication.
- IPC allow-list and untrusted-page isolation.
- Import preview and idempotent commit contracts.

### 15.2 Browser adapter tests

Use saved fixtures for Google, Bing, Maps, visual-search result pages, and representative company sites. Test selector/version isolation without making CI depend on live search engines. Maintain optional manual smoke tests against live public pages because search-engine markup changes over time.

### 15.3 Integration tests

- AI planner -> validated multi-query plan.
- Plan -> visible browser task states -> candidates with evidence.
- Pause, takeover, CAPTCHA state, resume, cancellation, and crash recovery.
- Desktop sign-in -> tenant/permission resolution -> credential revocation.
- Preview -> commit -> retry with same idempotency key -> exactly one imported result.
- Existing Aivoya lead -> enrichment without overwriting manual fields.

### 15.4 Cross-platform acceptance

Test signed development builds on supported Windows and macOS versions. Verify installation, updates, embedded browser rendering, local persistence, credential storage, image selection, Chinese input, DPI scaling, recovery after process termination, and Aivoya deep links.

### 15.5 Version 1 acceptance scenario

Given an authenticated user who enters a Chinese request for companies in a chosen country/region and optionally supplies a product image, the client:

1. produces multiple editable English search terms;
2. creates separate selected Google/Bing search and map/visual tasks;
3. executes them in a visible embedded browser with pause and takeover controls;
4. collects the requested number when available, while retaining all relevant company-role types;
5. extracts public website contact details with field-level sources;
6. deduplicates results without losing provenance;
7. previews selected records against Aivoya;
8. imports them exactly once after explicit confirmation; and
9. displays working links to the imported Aivoya Web records.

## 16. Delivery Sequence

Implementation should proceed in vertical increments:

1. Electron shell, secure IPC, local task store, and desktop build pipeline.
2. Production desktop authentication and shared API client contracts.
3. Chat planner with Chinese translation, English expansion, editable plans, and mock browser execution.
4. Visible Google/Bing Web and Maps adapters plus task controls.
5. Website discovery, public-contact extraction, evidence, and deduplication.
6. Image analysis and Google Lens/Bing Visual Search adapters.
7. Backend import preview/commit endpoints and desktop import workflow.
8. Recovery, security hardening, live smoke tests, packaging, signing, and updater readiness.

This sequence preserves the full approved scope while producing testable end-to-end slices early.
