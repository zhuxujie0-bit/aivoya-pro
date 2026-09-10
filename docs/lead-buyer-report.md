# Lead buyer report

The Customer Search and Lead Pool company drawers can generate a report from saved and connected data. Opening the drawer reads saved records only. **Generate buyer report** or **Update analysis** explicitly starts enrichment and analysis; neither action sends outreach.

The Web runtime uses its existing server-side provider configuration:

- `OUTSCRAPER_API_KEY` with `LEAD_SEARCH_PROVIDER=outscraper`: verify company identity, website and public business details.
- `APOLLO_API_KEY` with `LEAD_ENRICHMENT_PROVIDER=apollo`: retrieve the organization profile by its confirmed domain and search current-company contacts. `APOLLO_ENABLE_PERSON_ENRICHMENT=true` remains the explicit opt-in for unlocking work emails. Search-only responses are not treated as unlocked email/phone data.
- `PEOPLEDATALABS_API_KEY`: the existing configured contact provider or fallback; its company/contact call caps remain in effect.
- `IMPORTYETI_API_KEY` with `TRADE_DATA_PROVIDER=importyeti`: reuse or retrieve the matched customs profile. Legacy saved customs details are supported.
- `OPENAI_API_KEY`, optional `OPENAI_MODEL` and `OPENAI_BASE_URL`, with `LEAD_INTELLIGENCE_PROVIDER=openai`: interpret the retrieved evidence. Missing keys or an explicitly different provider mode are reported as unavailable/not connected; they do not select mock success.

Known company-name, domain and country conflicts reject matches before company fields are updated. Contact and trade writes merge under a tenant-scoped PostgreSQL row lock. Employee count, revenue, industry and founding year persist on Company. Existing source names, contact details and product terms remain unchanged.

The model receives normalized facts, not credentials. It selects existing fact IDs and a bounded suggested next step. The application renders bilingual labels and exact source values, so model prose cannot invent numbers, budgets or current purchase intent. Historical customs activity is labelled as historical. Known mock/generated source values are excluded from both report evidence and its profile response. Missing legacy source metadata does not receive an invented provider attribution.

Reports are stored in the tenant-scoped SearchJob result store, keyed by lead ID. A report expires after seven days or when the saved facts/provider configuration change. Company/contact enrichment reuses current saved data; customs detail retains the existing durable cache and explicit refresh behavior. The existing quota gate covers company/contact enrichment and AI tasks; provider usage is recorded. A failed provider or model keeps available facts and shows a partial report.

## Local validation and deployment prerequisite

Apply the additive Web migration `20260910113000_company_enrichment_fields` before running the changed Web runtime against an existing database. No canonical schema change is needed. Use the documented Web migrator URL; do not infer it from the canonical URL.

Focused tests cover provider matching, unsupported model output, cache behavior, bilingual rendering, stale asynchronous responses, partial failures and tenant isolation. `lead-buyer-report.postgres.test.ts` additionally uses an explicit `BUYER_REPORT_TEST_DATABASE_URL` pointing to a disposable local database named `aivoya_report_test`, after applying Web migrations. It tests migration preservation, concurrent updates and report persistence across fresh clients. Run repository commands through `scripts/use-node24`.

Verification for this change used mocked external responses and a temporary local PostgreSQL database. No production enrichment, migration, deployment or outbound messages were performed.

Verification record (Node 24, based on `origin/main` `5297fb21`): 130 focused tests pass, including the PostgreSQL cases and the report-enabled drawer. Web build/typecheck, changed-file ESLint, `check:i18n` (3,449 keys), and `git diff --check` pass. The full Web run is not green: 175 failed, 1,788 passed, 116 skipped, primarily legacy migration/V2 tests and existing UI expectations. Both proxy-contract failures also reproduce with the unchanged `main` configuration and tests. Root `npm test` stops after 339/340 script tests on `SECURITY_BINARY_FILE` for committed binary assets; full-workspace lint also reports errors outside this change. These broader failures were not repaired as part of this report work.
