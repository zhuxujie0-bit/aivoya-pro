-- AlterTable
-- 这一列在 schema 里早就声明了，却从来没有迁移创建过它（漂移）。
-- 生产库里它确实存在——写读这一列的代码没有用显式 select，线索接口一直正常。
-- 所以这里必须幂等：在生产是空操作，在全新库上补齐漂移。不加 IF NOT EXISTS 会直接打断部署。
ALTER TABLE "Company" ADD COLUMN IF NOT EXISTS "description" TEXT;
