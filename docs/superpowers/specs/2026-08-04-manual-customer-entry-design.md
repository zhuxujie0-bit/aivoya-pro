# Manual Customer Entry Design

**Date:** 2026-08-04

## Goal

Let an Aivoya user manually add one company and one primary contact from the existing Leads Pool, persist the record in the server database, and make it visible to every authorized user in the same tenant. The MVP must preserve the existing visual system and must not share client-contributed records across tenants.

## Product decision

The MVP uses the existing Leads workflow rather than introducing separate Companies and People modules. A new `添加客户` action opens one compact dialog, saves the company and primary contact through the existing Leads API, and inserts the resulting lead into the current table.

The data belongs to the contributing tenant's CRM dataset for this MVP. A future Aivoya contributor directory may reuse the normalized records only after separate terms, consent, opt-out, provenance, and verification work. Cross-tenant reuse is explicitly out of scope.

## Scope

### Included

- One new `添加客户` button beside `导入 CSV` in the existing Leads Pool header.
- One dialog using existing Aivoya button, dialog, input, spacing, typography, validation, toast, and loading patterns.
- Company fields:
  - company name, required;
  - website;
  - industry/category;
  - country;
  - state/province;
  - city;
  - address;
  - company phone.
- Primary-contact fields:
  - full name, required;
  - job title;
  - business email;
  - direct phone;
  - LinkedIn URL.
- Durable tenant-scoped persistence for the company, contact, source, evidence, and lead.
- Automatic loading of persisted leads when the Leads Pool opens.
- Safe merge behavior for likely duplicates.
- Audit attribution through `Lead.createdByUserId`.
- A new display source, `手动添加`.

### Excluded

- A global, cross-tenant Aivoya contact directory.
- Separate Companies or People pages.
- Adding several contacts in the initial dialog.
- Custom fields, notes, tags, lists, ownership assignment, bulk editing, or enrichment.
- Changes to the sidebar, page layout, table layout, filters, pagination, campaigns, email, WhatsApp, or Unibox.
- Live provider, email, or WhatsApp activity during creation.

## User experience

The Leads Pool header gains one outlined `添加客户` button immediately beside `导入 CSV`. Existing actions retain their order, style, and behavior apart from the insertion of this one matching action.

Selecting it opens a dialog with two compact sections: `公司信息` and `主要联系人`. The dialog uses the existing maximum width and visual primitives. Required fields are marked using the existing form convention. Optional inputs remain visually secondary.

`保存客户` enters a loading state and prevents duplicate submission. On success:

- the dialog closes;
- the returned lead is mapped through the same server-lead adapter used by search synchronization;
- the record appears at the top of the current table without a reload;
- a new record shows `客户已添加`;
- a deduplicated merge shows `已更新现有客户`.

The lead starts as `新发现`, `手动添加`, and pending verification. Existing filtering, drawer, verification, export, removal, and campaign actions work without special cases.

Validation or server failure keeps the dialog open and preserves entered values. Feedback uses the existing inline error and toast regions. Failure to load persisted records on page entry does not erase demo or already loaded records; it shows a non-blocking existing-style error.

## Architecture

### Request boundary

The Leads runtime will use the existing `RequestActorResolver` used by email and WhatsApp. Each request resolves a `RequestActor` before repository work. The actor's `tenantId` is the only visibility boundary for manual customer records. `createdByUserId` records who entered the lead but does not limit other users in that tenant from viewing it.

Development continues to use the existing explicit development actor environment variables. Production remains fail-closed when actor identity is unavailable.

### Runtime and repository

The current in-memory Leads repository remains available for isolated unit tests. When `DATABASE_URL` is configured, the runtime uses a new Prisma-backed Leads repository.

Repository operations accept the actor or tenant explicitly. List, get, create, verify, and stage mutation operations apply the tenant predicate at the database boundary. IDs or deduplication keys supplied by another tenant never grant access.

Manual creation is one repository transaction that writes or merges:

1. `SearchSource` with mode `manual`, operation `manual_customer_entry`, and a user-contributed license/provenance statement;
2. `Company`;
3. `Contact`;
4. `LeadEvidence` describing manual entry without copying private notes;
5. `Lead`, including `createdByUserId`, stage `new`, and verification `unknown`.

If any write fails, the transaction rolls back all five units.

### Schema

Add nullable `createdByUserId String?` to `Lead` with a tenant/creator index suitable for audit queries. Existing records migrate with `NULL`. No ownership foreign key is introduced because persistent application users are not modeled in this schema.

Existing Company, Contact, Lead, SearchSource, and LeadEvidence fields are reused. No parallel manual-customer table is created.

## API contract

`POST /api/v1/leads` remains the creation endpoint and accepts a structured manual-entry body:

```json
{
  "company": {
    "name": "Nordwind Automotive GmbH",
    "website": "https://nordwind.example",
    "category": "Automotive components",
    "country": "Germany",
    "state": "Bavaria",
    "city": "Munich",
    "address": "Example Strasse 1",
    "phone": "+49 89 555 0100"
  },
  "contact": {
    "fullName": "Jan Becker",
    "title": "Procurement Manager",
    "email": "jan.becker@nordwind.example",
    "phone": "+49 171 555 0100",
    "linkedinUrl": "https://www.linkedin.com/in/jan-becker"
  },
  "source": "manual"
}
```

The server does not accept tenant ID, creator ID, score, stage, verification status, source IDs, evidence IDs, or database IDs from the browser. Those values are derived from the resolved actor and server policy.

Responses use the existing API envelope:

- `201` with `{ ok: true, lead, duplicate: false }` for a new lead;
- `200` with `{ ok: true, lead, duplicate: true }` for a safe merge;
- `400` with a sanitized `validation_failed` error for invalid input;
- the existing sanitized server-error behavior for unexpected failures.

`GET /api/v1/leads` returns only the resolved tenant's expanded leads. The page calls it automatically on entry and merges records by stable lead ID.

CSV import remains supported. Its current contract may use the same transactional persistence service internally, but the CSV dialog and visible workflow do not change in this feature.

## Validation and normalization

- Trim all strings and convert empty optional strings to absent values.
- Company and contact names are required after trimming.
- Enforce conservative field-length limits at both client and server boundaries.
- Accept only `http` or `https` website and LinkedIn URLs.
- Normalize website hosts and LinkedIn URLs before deduplication.
- Validate business email syntax and store email lowercase.
- Normalize phone strings for comparison without manufacturing a country code.
- Ignore browser-supplied provenance, verification, stage, scoring, tenant, and audit fields.
- Error messages identify the invalid field but never expose database errors or another tenant's data.

## Deduplication and merge rules

Company deduplication uses:

1. normalized website domain when present;
2. otherwise normalized company name plus normalized country.

Contact deduplication uses:

1. normalized business email when present;
2. otherwise company ID plus normalized full name and normalized phone.

Lead deduplication uses company ID plus contact ID.

All deduplication is tenant-scoped. A record in another tenant is never treated as a visible duplicate.

For a duplicate, the transaction fills or replaces fields only when the new request supplies a non-empty normalized value. It retains existing source IDs and appends the new manual source and evidence IDs uniquely. It does not reset stage, verification results, scores, campaign state, or history.

## Frontend data flow

1. The Leads page mounts and requests persisted tenant leads.
2. Returned records are mapped through the existing Task 3 lead adapter, extended to display the manual source correctly.
3. Persisted records are merged by stable lead ID with existing demo, buyer-intelligence, and Voya records.
4. The user opens `添加客户`, completes the two sections, and submits.
5. The client sends only the allowlisted structured fields.
6. The response is mapped and inserted at the top, replacing a matching ID if it was a duplicate.
7. Existing filters and pagination recalculate through current state logic.

The existing `同步真实数据` action remains available and unchanged.

## Failure handling

- Client validation prevents obvious invalid submissions but server validation is authoritative.
- The save button remains disabled while one request is active.
- A request failure keeps the form open with all values preserved.
- Database failure rolls back the transaction and returns a sanitized error.
- A duplicate race is resolved through database uniqueness plus transactional retry/readback, never by inserting a second company/contact/lead.
- A stale page-load response cannot overwrite a newly created lead; merges use stable IDs and prefer the latest local successful mutation.
- Unmount or dialog close prevents late requests from producing state updates or duplicate toasts.

## Testing and acceptance criteria

### Repository and API

- A valid company and primary contact survive repository/runtime recreation against SQLite.
- Company, contact, source, evidence, and lead are committed atomically.
- Forced failure leaves no partial rows.
- Tenant A can list and mutate its record; tenant B cannot list, read, update, verify, or change its stage.
- `createdByUserId` comes from the resolved actor, never the body.
- Duplicate domain and duplicate email submissions merge rather than duplicate.
- Fallback name/country and company/name/phone deduplication work when domain/email are absent.
- Empty names, malformed email, invalid URL schemes, oversized fields, and injected server-owned fields fail safely.
- Concurrent duplicate submissions converge to one company, contact, and lead.

### Client and UI

- The new button uses the existing header action style and opens the dialog.
- Required fields, optional fields, loading state, and preserved-error state behave as specified.
- Successful new and duplicate responses use distinct existing-style messages.
- Persisted leads load automatically and merge without removing existing rows.
- A stale load cannot remove or downgrade a newly submitted record.
- Manual records display `手动添加`, `新发现`, and pending verification.
- Existing CSV import, sync, filters, pagination, verification, drawer, and actions remain functional.

### Regression and safety

- Full tests and production build pass.
- Existing email, WhatsApp, Unibox, search, and campaign behavior remains unchanged.
- Tests use temporary SQLite, fake actors, and mocked HTTP only; no provider, email, or WhatsApp call is made.

## Rollout

Apply the forward-only migration before deploying the runtime. The feature needs no environment toggle beyond the existing database and actor configuration. The in-memory repository is test-only or explicit fallback; production with a configured database must use Prisma persistence.

Operational verification creates a synthetic manual customer in a non-production tenant, restarts the runtime, confirms the record remains, confirms another tenant cannot access it, and then removes the synthetic data through a controlled database fixture or future product deletion flow.
