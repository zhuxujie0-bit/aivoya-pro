import { defineMessages } from '../types'

export default defineMessages({
  zh: {
    'cx-reviews.loading': '正在加载真实待审核内容…',
    'cx-reviews.loadFailed': '待审核内容加载失败，当前结果未知，不能视为全部处理。',
    'cx-reviews.loadFailedStale': '刷新失败，以下为上次成功读取的待审核内容。',
    'cx-reviews.stale': '当前显示的是上次成功读取的数据。',
    'cx-reviews.retry': '重试',
    'cx-reviews.bulkApproved': '已批准 {count} 项，尚未发送',
    'cx-reviews.bulkFailed': '{count} 项批准失败，仍保留在队列中',
  },
  en: {
    'cx-reviews.loading': 'Loading real review items…',
    'cx-reviews.loadFailed': 'Review items could not be loaded. The result is unknown and cannot be treated as fully processed.',
    'cx-reviews.loadFailedStale': 'Refresh failed. These items are from the last successful read.',
    'cx-reviews.stale': 'Showing data from the last successful read.',
    'cx-reviews.retry': 'Retry',
    'cx-reviews.bulkApproved': '{count} items approved, not sent',
    'cx-reviews.bulkFailed': '{count} items failed approval and remain in the queue',
  },
})
