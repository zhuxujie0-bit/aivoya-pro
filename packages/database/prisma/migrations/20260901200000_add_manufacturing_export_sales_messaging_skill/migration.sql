SET ROLE aivoya_owner;

-- This is an additive contract-registry change only. It permits durable runs for
-- Zhibi's draft-generation Skill; it does not register a worker, provider,
-- campaign mutation, scheduler, transport, or external communication path.
ALTER TABLE agent_skill_runs
  DROP CONSTRAINT agent_skill_runs_skill_id_check;

ALTER TABLE agent_skill_runs
  ADD CONSTRAINT agent_skill_runs_skill_id_check CHECK (skill_id IN (
    'xiwei/extract-product-evidence', 'xiwei/build-product-profile', 'xiwei/refresh-product-profile',
    'guanlan/research-target-market', 'guanlan/design-buyer-search', 'guanlan/monitor-market-signals',
    'lieying/discover-buyers', 'lieying/verify-company-identity', 'lieying/enrich-buyer-contacts',
    'zhiyin/score-buyer-opportunity', 'zhiyin/qualify-buyer', 'zhiyin/form-value-hypothesis',
    'zhibi/draft-outreach-message', 'zhibi/draft-inbox-reply',
    'zhibi/manufacturing-export-sales-messaging', 'zhibi/revise-content',
    'shouheng/validate-claims', 'shouheng/preflight-action', 'shouheng/open-review-gate',
    'feishu/schedule-approved-outreach', 'feishu/execute-channel-send', 'feishu/monitor-channel-risk',
    'fupan/classify-outcome', 'fupan/attribute-outcomes', 'fupan/propose-recalibration'
  ));

RESET ROLE;
