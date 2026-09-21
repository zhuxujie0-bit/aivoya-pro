-- 跨任务复用的查找索引。
--
-- 复用的判据是「同一批输入 + 同一个 provider 身份 + 这一步已经成功」，而不是
-- 「谁持有 cawc_provider_request_key 那个唯一键」。唯一键只负责防止并发重复提交；
-- 它的持有者一旦终态失败（供应商抖动，或者用户取消生成）就再也不会成功，却仍然
-- 永久占着那个键，于是后续同输入的任务只能各自让位、各自全额付费，谁也复用不了谁。
--
-- input_fingerprint 本身已经包含 provider 身份（见 pipeline.ts 的 stageInputFingerprint），
-- 所以它相同即代表这是同一个付费请求。
SET ROLE aivoya_owner;

CREATE INDEX IF NOT EXISTS cawc_reusable_idx
  ON public.content_asset_workflow_checkpoints (tenant_id, provider_id, step, input_fingerprint, status);

RESET ROLE;
