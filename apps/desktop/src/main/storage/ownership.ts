import type { DatabaseSync } from 'node:sqlite'

// 迁移 v5 之前入库的行没有归属（owner_user_id = ''）。存量数据在本机，谁在用这台机器
// 只有登录这件事能回答，所以认领放在运行时：升级后第一个登录的账号接管全部历史数据。
//
// 幂等 —— 第二个账号登录时 WHERE owner_user_id = '' 已经匹配不到任何行，抢不走。
//
// 刻意不用 database.transaction()：那个包装没有嵌套保护（database.ts:22），
// 一旦本函数被从别的事务回调里调到就会报 cannot start a transaction within a transaction，
// 还会在 ROLLBACK 时误伤外层。三条 UPDATE 各自原子，中途失败最多留下部分认领，
// 下次登录会把剩下的补齐。
export function claimUnownedLocalData(database: DatabaseSync, userId: string): {
  tasks: number
  candidates: number
  importMarks: number
} {
  if (!userId) return { tasks: 0, candidates: 0, importMarks: 0 }
  const claim = (table: string): number => Number(
    database.prepare(`UPDATE ${table} SET owner_user_id = ? WHERE owner_user_id = ''`).run(userId).changes,
  )
  return {
    tasks: claim('tasks'),
    candidates: claim('candidates'),
    // 标记跟着候选一起认领。本地没有任何信息能还原「这条是谁导入的」
    // （import_runs 表从来没被写过），而清空标记会让认领账号重新导入一遍，
    // 在服务端撞上域名唯一索引并让整批 commit 回滚——留着是两害相权。
    importMarks: claim('import_marks'),
  }
}
