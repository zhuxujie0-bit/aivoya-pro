import { createEpochController } from './collector-epoch-controller.mjs';
import { validateTask } from './collector-v3-contract.mjs';
import {
  operatorInputFromTask,
  validateOperatorInvocation,
} from './operator-registry.mjs';

export function createCollectionController({ taskStore, registry, driver, workflow = null, onProjection = null, clock = () => new Date().toISOString() }) {
  if (!taskStore || typeof taskStore.createTask !== 'function' || typeof taskStore.readTask !== 'function' || typeof taskStore.commitTaskTransition !== 'function') throw new TypeError('taskStore 无效');
  if (!registry || typeof registry !== 'object') throw new TypeError('算子 registry 无效');
  assertDriver(driver);
  if (workflow !== null && typeof workflow.run !== 'function') throw new TypeError('workflow 无效');
  let active = null;
  let reservation = null;

  async function startTask(input) {
    validateTask(input);
    if (input.status !== 'IDLE' || input.controlOwner !== 'AUTOMATION' || input.epoch !== 0) throw controlError('TASK_ALREADY_ACTIVE', '任务必须从 IDLE/AUTOMATION/epoch0 开始');
    reserve(input.taskId);
    try {
      const persisted = await taskStore.readTask(input.taskId).catch((error) => {
        if (error?.code === 'STORAGE_BLOCKED' && /不存在/u.test(error.message)) return null;
        throw error;
      });
      if (persisted && persisted.status !== 'IDLE') throw controlError('TASK_ALREADY_ACTIVE', '任务已经被启动或结束');
      const created = await taskStore.createTask(input);
      const next = cloneTask(created, { status: 'RUNNING', controlOwner: 'AUTOMATION', safeNextStep: 'CONTINUE' });
      const started = await transition(created, next, 'TASK_STARTED', `start.${created.taskId}.0.0`);
      beginRun(started, { rerun: false });
      reservation = null;
      return started;
    } finally { if (reservation?.taskId === input.taskId) reservation = null; }
  }

  async function pauseAndTakeOver({ taskId, expectedEpoch }) {
    const task = await authoritative(taskId, expectedEpoch);
    if (task.status !== 'RUNNING' || task.controlOwner !== 'AUTOMATION') throw controlError('INVALID_CONTROL_STATE', '只有自动运行中的任务可以暂停接管');
    if (!active || active.taskId !== taskId) return persistPause(task);
    active.pauseRequested = true;
    return waitFor(active);
  }

  async function rerunCurrent({ taskId, expectedEpoch }) {
    reserve(taskId);
    try {
      const task = await authoritative(taskId, expectedEpoch);
      if (task.status !== 'PAUSED' || task.controlOwner !== 'HUMAN') throw controlError('INVALID_CONTROL_STATE', '只有人工暂停任务可以重跑');
      if (!task.currentContact?.profileUrl) throw controlError('TASK_INPUT_UNAVAILABLE', '任务缺少当前联系人');
      const next = cloneTask(task, {
        status: 'RUNNING', controlOwner: 'AUTOMATION', epoch: task.epoch + 1,
        phase: 'PROFILE_ENTRY', currentOperator: null, safeNextStep: 'CONTINUE',
      });
      const recovered = await transition(task, next, 'TASK_RECOVERED', `rerun.${taskId}.${task.epoch}.${next.epoch}`);
      beginRun(recovered, { rerun: true });
      reservation = null;
      return recovered;
    } finally { if (reservation?.taskId === taskId) reservation = null; }
  }

  async function cancelTask({ taskId, expectedEpoch }) {
    const task = await authoritative(taskId, expectedEpoch);
    if (task.status !== 'RUNNING' || task.controlOwner !== 'AUTOMATION') throw controlError('INVALID_CONTROL_STATE', '只有自动运行中的任务可以结束');
    const run = active?.taskId === taskId ? active : null;
    if (run) {
      run.cancelRequested = true;
      run.epochController.abortStaleQueue();
      try { driver.abort(); } catch { /* cancellation remains persisted below */ }
    }
    try {
      const cancelled = await persistCancel(task);
      if (run) settleRun(run, controlError('CANCELLED', '任务已结束'));
      return cancelled;
    } catch (error) {
      if (run) settleRun(run, error);
      throw error;
    }
  }

  async function pauseForShutdown() {
    if (!active) return { taskId: null, epoch: null, status: 'IDLE' };
    const task = await taskStore.readTask(active.taskId);
    if (task.status !== 'RUNNING' || task.controlOwner !== 'AUTOMATION') {
      settleRun(active, null, task);
      return { taskId: null, epoch: null, status: 'IDLE' };
    }
    active.pauseRequested = true;
    active.shutdownRequested = true;
    active.epochController.abortStaleQueue();
    try { driver.abort(); } catch { /* shutdown still commits PAUSED below */ }
    const paused = await waitFor(active);
    return { taskId: paused.taskId, epoch: paused.epoch, status: 'PAUSED' };
  }

  async function getState(taskId) { return taskStore.readTask(taskId); }

  function beginRun(task, options) {
    const run = {
      taskId: task.taskId,
      epochController: createEpochController(task),
      pauseRequested: false, shutdownRequested: false, cancelRequested: false,
      waiters: [], settled: false,
    };
    active = run;
    run.promise = runTask(task, run, options).catch((error) => handleRunError(run, error));
    run.promise.finally(() => {
      if (active === run && !run.settled) active = null;
    }).catch(() => undefined);
    return run;
  }

  async function runTask(initial, run, { rerun }) {
    let task = initial;
    if (workflow) {
      const result = await workflow.run({ task, epoch: task.epoch, rerun, isCancelled: () => run.pauseRequested || run.cancelRequested, signal: run.epochController.signal });
      settleRun(run, null, result);
      return result;
    }
    let firstPageState;
    await guarded(run, task, () => driver.assertSession());
    firstPageState = await guarded(run, task, () => driver.snapshot());
    const ids = rerun ? ['profile.enter-standard@1'] : ['search.apply@1'];
    for (const operatorId of ids) {
      if (run.pauseRequested || run.cancelRequested) break;
      task = await taskStore.readTask(run.taskId);
      run.epochController.assert(task.epoch);
      const definition = registry[operatorId];
      if (!definition) throw stableBlock('UNKNOWN_OPERATOR');
      const pageState = firstPageState && operatorId === ids[0] ? normalizePageState(firstPageState) : normalizePageState(await guarded(run, task, () => driver.snapshot()));
      const invocation = {
        operatorId, taskId: task.taskId, epoch: task.epoch, planHash: task.planHash,
        pageType: pageState.pageType, anchorKey: pageState.anchorKey,
        input: operatorInputFromTask(task, operatorId),
      };
      validateOperatorInvocation(invocation, pageState, task);
      await guarded(run, task, () => driver.execute(invocation, { signal: run.epochController.signal }));
      task = await taskStore.readTask(run.taskId);
      run.epochController.assert(task.epoch);
    }
    if (run.cancelRequested) return;
    if (run.pauseRequested) {
      const paused = await persistPause(await taskStore.readTask(run.taskId));
      settleRun(run, null, paused);
      return;
    }
    const current = await taskStore.readTask(run.taskId);
    const paused = cloneTask(current, {
      status: 'PAUSED', controlOwner: 'HUMAN', epoch: current.epoch + 1,
      currentOperator: null, safeNextStep: 'WAIT_FOR_WORKFLOW',
    });
    const ended = await transition(current, paused, 'CONTROL_CHANGED', `natural.${run.taskId}.${current.epoch}.${paused.epoch}`);
    settleRun(run, null, ended);
  }

  async function guarded(run, task, operation) {
    const authoritativeTask = await taskStore.readTask(task.taskId);
    run.epochController.assert(authoritativeTask.epoch);
    if (authoritativeTask.status !== 'RUNNING' || authoritativeTask.controlOwner !== 'AUTOMATION') throw controlError('EPOCH_STALE', '任务控制权已改变');
    if (run.pauseRequested || run.cancelRequested) {
      const error = new Error('控制请求使队列失效');
      error.code = 'ABORT_ERR';
      throw error;
    }
    const result = await operation();
    const after = await taskStore.readTask(task.taskId);
    run.epochController.assert(after.epoch);
    if (after.status !== 'RUNNING' || after.controlOwner !== 'AUTOMATION') throw controlError('EPOCH_STALE', '任务控制权已改变');
    return result;
  }

  async function persistPause(task) {
    if (task.status === 'PAUSED' && task.controlOwner === 'HUMAN') return task;
    const next = cloneTask(task, {
      status: 'PAUSED', controlOwner: 'HUMAN', epoch: task.epoch + 1,
      currentOperator: null, safeNextStep: 'RERUN_CURRENT',
    });
    const paused = await transition(task, next, 'CONTROL_CHANGED', `pause.${task.taskId}.${task.epoch}.${next.epoch}`);
    if (active?.taskId === task.taskId) {
      active.epochController.takeOwnership('HUMAN');
      active = null;
    }
    return paused;
  }

  async function persistCancel(task) {
    const next = cloneTask(task, {
      status: 'CANCELLED', controlOwner: 'HUMAN', epoch: task.epoch + 1,
      currentOperator: null, safeNextStep: 'START',
    });
    const cancelled = await transition(task, next, 'TASK_CANCELLED', `cancel.${task.taskId}.${task.epoch}.${next.epoch}`);
    if (active?.taskId === task.taskId) active = null;
    return cancelled;
  }

  async function authoritative(taskId, expectedEpoch) {
    const task = await taskStore.readTask(taskId);
    if (task.epoch !== expectedEpoch) throw controlError('EPOCH_STALE', '任务 epoch 已过期');
    return task;
  }

  async function transition(current, next, eventType, transitionId) {
    validateTask(next);
    const transitioned = await taskStore.commitTaskTransition({
      taskId: current.taskId, expectedEpoch: current.epoch, transitionId, eventType, nextTask: next, occurredAt: now(clock),
    });
    if (typeof onProjection === 'function') await onProjection(transitioned);
    return transitioned;
  }

  async function handleRunError(run, error) {
    if (run.cancelRequested) return;
    if (error?.code === 'EPOCH_STALE') {
      try {
        const current = await taskStore.readTask(run.taskId);
        if (current.status === 'PAUSED' && current.controlOwner === 'HUMAN') settleRun(run, null, current);
        else settleRun(run, controlError(current.status === 'CANCELLED' ? 'CANCELLED' : current.status === 'BLOCKED' ? 'BLOCKED' : 'EPOCH_STALE', '任务控制状态已改变'));
      } catch (staleError) {
        settleRun(run, staleError);
      }
      return;
    }
    if (run.pauseRequested || error?.code === 'ABORT_ERR') {
      try {
        const current = await taskStore.readTask(run.taskId);
        if (current.status === 'RUNNING') {
          const paused = await persistPause(current);
          settleRun(run, null, paused);
        } else {
          settleRun(run, null, current);
        }
      } catch (pauseError) {
        settleRun(run, pauseError);
      }
      return;
    }
    try {
      const task = await taskStore.readTask(run.taskId);
      if (task.status !== 'RUNNING') return;
      const blocked = cloneTask(task, {
        status: 'BLOCKED', currentOperator: null, blockedReason: stableReason(error), safeNextStep: 'USER_REVIEW',
      });
      await transition(task, blocked, 'TASK_BLOCKED', `blocked.${task.taskId}.${task.epoch}.${task.epoch}`);
    } catch (transitionError) {
      settleRun(run, transitionError);
    } finally {
      if (active === run) active = null;
    }
  }

  function reserve(taskId) {
    if (active || reservation) throw controlError('BUSY', '已有任务控制请求正在处理');
    reservation = { taskId };
  }

  function waitFor(run) {
    return new Promise((resolve, reject) => {
      if (run.settled) { reject(controlError('CONTROL_SETTLED', '任务控制请求已结束')); return; }
      run.waiters.push({ resolve, reject });
    });
  }

  function settleRun(run, error, value) {
    if (!run || run.settled) return;
    run.settled = true;
    for (const waiter of run.waiters.splice(0)) {
      if (error) waiter.reject(error); else waiter.resolve(value);
    }
    if (active === run) active = null;
  }

  return Object.freeze({ startTask, pauseAndTakeOver, rerunCurrent, cancelTask, pauseForShutdown, getState });
}

function assertDriver(driver) {
  if (!driver || typeof driver.assertSession !== 'function' || typeof driver.snapshot !== 'function' || typeof driver.execute !== 'function' || typeof driver.abort !== 'function') throw new TypeError('PageDriver 无效');
  if (typeof driver.viewId !== 'string' || typeof driver.sessionPartition !== 'string') throw new TypeError('PageDriver 会话标识无效');
}

function normalizePageState(snapshot) {
  const state = snapshot?.pageState ?? snapshot;
  if (!state || typeof state !== 'object') throw stableBlock('INVALID_PAGE_STATE');
  return state;
}

function cloneTask(task, patch) { return structuredClone({ ...task, ...patch }); }
function now(clock) { const value = typeof clock === 'function' ? clock() : clock?.now?.(); return typeof value === 'string' ? value : new Date(value ?? Date.now()).toISOString(); }
function stableReason(error) { return error?.code && typeof error.code === 'string' ? error.code : 'OPERATOR_BLOCKED'; }
function stableBlock(code) { const error = new Error(code); error.code = code; return error; }
function controlError(code, message) { const error = new Error(message); error.code = code; return error; }
