import { validateTask } from './collector-v3-contract.mjs';

export function createEpochController(task) {
  validateTask(task);
  let epoch = task.epoch;
  let owner = task.controlOwner;
  let queue = new AbortController();
  return Object.freeze({
    current: () => epoch,
    get owner() { return owner; },
    get signal() { return queue.signal; },
    takeOwnership(nextOwner) {
      if (nextOwner !== 'AUTOMATION' && nextOwner !== 'HUMAN') throw new TypeError('控制权无效');
      queue.abort();
      queue = new AbortController();
      epoch += 1;
      owner = nextOwner;
      return epoch;
    },
    assert(expectedEpoch) {
      if (!Number.isSafeInteger(expectedEpoch) || expectedEpoch !== epoch) {
        const error = new Error(`epoch 已过期：期望 ${expectedEpoch}，实际 ${epoch}`);
        error.code = 'EPOCH_STALE';
        throw error;
      }
      return true;
    },
    abortStaleQueue() { queue.abort(); },
  });
}
