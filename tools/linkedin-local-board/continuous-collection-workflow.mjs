import { createCollectorRecord, validateTask } from './collector-v3-contract.mjs';

const SECTION_SCOPES = Object.freeze([['ABOUT', 'about'], ['EXPERIENCE', 'experience'], ['EDUCATION', 'education'], ['SKILLS', 'skills']]);

export function createContinuousCollectionWorkflow({ taskStore, eventStore, driver, onProjection = null, clock = () => new Date().toISOString() }) {
  if (!taskStore || typeof taskStore.readTask !== 'function' || typeof taskStore.commitContact !== 'function' || typeof taskStore.persistCandidates !== 'function') throw new TypeError('taskStore 无效');
  if (!eventStore || typeof eventStore.append !== 'function') throw new TypeError('eventStore 无效');
  if (!driver || typeof driver.execute !== 'function' || typeof driver.snapshot !== 'function' || typeof driver.assertSession !== 'function') throw new TypeError('driver 无效');
  let eventRefSink = null;

  async function run({ task: initial, epoch = initial?.epoch, rerun = false, isCancelled = () => false, signal = null }) {
    validateTask(initial);
    let task = await taskStore.readTask(initial.taskId);
    if (task.epoch !== epoch) throw workflowError('EPOCH_STALE', '任务 epoch 已过期');
    if (task.status === 'IDLE') task = await transition(task, { ...task, status: 'RUNNING', safeNextStep: 'CONTINUE' }, 'TASK_STARTED', `workflow-start.${task.taskId}`);
    if (task.status !== 'RUNNING' || task.controlOwner !== 'AUTOMATION') throw workflowError('INVALID_CONTROL_STATE', '任务不属于自动运行');
    try {
      const operatorEventRefs = []; eventRefSink = operatorEventRefs;
      if (isCancelled() || signal?.aborted) throw workflowError('ABORT_ERR', '任务已暂停或结束');
      await driver.assertSession();
      let rerunProfile = null;
      const discoveredEvidence = [];
      if (rerun && task.currentContact?.profileUrl) {
        const rerunOutput = await invoke('profile.enter-standard@1', 'PROFILE_ENTRY', task, { profileUrl: task.currentContact.profileUrl }, signal);
        collectEvidence(rerunOutput, discoveredEvidence);
        rerunProfile = outputValue(rerunOutput);
        await invoke('page.wait-stable@1', 'PROFILE_ENTRY', task, {}, signal);
      } else {
        await invoke('search.apply@1', 'SEARCH', task, { search: structuredClone(task.plan.search), scope: [...task.plan.scope] }, signal);
        await invoke('page.wait-stable@1', 'RESULTS', task, {}, signal);
      }
      task = await taskStore.readTask(task.taskId);
      let searchComplete = false;
      while (task.counts.completed < task.plan.targetCount && !searchComplete) {
        if (isCancelled()) throw workflowError('ABORT_ERR', '任务已暂停或结束');
        task = await taskStore.readTask(task.taskId);
        if (task.checkpoint.candidateCursor >= task.candidateQueue.length) {
          const page = task.checkpoint.page;
          if (task.counts.completed > 0) {
            await invoke('navigation.restore-results@1', 'ADVANCE', task, { page }, signal);
            task = await taskStore.readTask(task.taskId);
          }
          const readOutput = await invoke('results.read@1', 'RESULTS', task, {}, signal);
          collectEvidence(readOutput, discoveredEvidence);
          const candidates = outputValue(readOutput).discoveredCandidates ?? outputValue(readOutput).candidates ?? [];
          if (candidates.length) {
            task = await taskStore.persistCandidates({ task, candidates, page, occurredAt: now(clock) });
            await publish(task);
          } else {
            const nextOutput = await invoke('results.next-page@1', 'RESULTS', task, { page }, signal);
            collectEvidence(nextOutput, discoveredEvidence);
            await invoke('page.wait-stable@1', 'RESULTS', task, {}, signal);
            const next = outputValue(nextOutput).candidates ?? outputValue(nextOutput).discoveredCandidates ?? [];
            if (!next.length) { searchComplete = true; break; }
            task = await taskStore.persistCandidates({ task: await taskStore.readTask(task.taskId), candidates: next, page: numberValue(outputValue(nextOutput).page) || page + 1, occurredAt: now(clock) });
            await publish(task);
          }
        }
        task = await taskStore.readTask(task.taskId);
        if (task.counts.completed > 0) {
          await invoke('navigation.restore-results@1', 'ADVANCE', task, { page: task.checkpoint.page }, signal);
          await invoke('page.wait-stable@1', 'RESULTS', task, {}, signal);
          task = await taskStore.readTask(task.taskId);
        }
        const candidate = task.candidateQueue[task.checkpoint.candidateCursor];
        if (!candidate) { searchComplete = true; break; }
        const collectedEvidence = [...discoveredEvidence];
        task = await persistExecution({ ...task, currentContact: { profileUrl: candidate.profileUrl, fullName: candidate.fullName } }, 'PROFILE_ENTRY', 'results.select-next@1');
        await invoke('results.select-next@1', 'PROFILE_ENTRY', task, { candidateCursor: task.checkpoint.candidateCursor }, signal);
        task = await taskStore.readTask(task.taskId);
        const profileEnvelope = rerunProfile && rerunProfile.profileUrl === candidate.profileUrl
          ? { result: rerunProfile }
          : await invoke('profile.enter-standard@1', 'PROFILE_ENTRY', task, { profileUrl: candidate.profileUrl }, signal);
        collectEvidence(profileEnvelope, collectedEvidence);
        const profile = outputValue(profileEnvelope);
        rerunProfile = null;
        await invoke('page.wait-stable@1', 'PROFILE_ENTRY', task, {}, signal);
        const sections = {};
        for (const [scope, section] of SECTION_SCOPES) {
          if (!task.plan.scope.includes(scope)) continue;
          await invoke('profile.open-section@1', 'PROFILE_SECTION', task, { section }, signal);
          const sectionOutput = await invoke('profile.read-section@1', 'PROFILE_SECTION', task, { section }, signal);
          collectEvidence(sectionOutput, collectedEvidence);
          sections[section] = outputValue(sectionOutput);
        }
        let contacts = [];
        if (task.plan.scope.includes('CONTACTS')) {
          await invoke('profile.open-contact-info@1', 'PROFILE_SECTION', task, {}, signal);
          await invoke('page.wait-stable@1', 'PROFILE_SECTION', task, {}, signal);
          const contactOutput = await invoke('profile.read-contact-info@1', 'PROFILE_SECTION', task, {}, signal);
          collectEvidence(contactOutput, collectedEvidence);
          contacts = outputValue(contactOutput).contacts ?? [];
        }
        let activities = [];
        if (task.plan.scope.includes('ACTIVITIES')) {
          await invoke('profile.open-activity@1', 'PROFILE_SECTION', task, { limit: task.plan.activityLimit }, signal);
          await invoke('page.wait-stable@1', 'PROFILE_SECTION', task, {}, signal);
          const activityOutput = await invoke('profile.read-activity@1', 'PROFILE_SECTION', task, { limit: task.plan.activityLimit }, signal);
          collectEvidence(activityOutput, collectedEvidence);
          activities = outputValue(activityOutput).activities ?? [];
        }
        const experience = sections.experience ?? {};
        const experienceFields = experience.fields ?? experience;
        const roles = (experienceFields.currentRoles ?? profile.currentRoles ?? []).filter((role) => role?.isCurrent === true);
        let companies = [];
        if (task.plan.scope.includes('COMPANY_OVERVIEW') && roles.length === 1 && roles[0].companyUrl) {
          task = await persistExecution({ ...task, currentContact: { ...task.currentContact, companyUrl: roles[0].companyUrl } }, 'COMPANY', 'company.enter@1');
          const company = outputValue(await invoke('company.enter@1', 'COMPANY', task, { companyUrl: roles[0].companyUrl }, signal));
          await invoke('page.wait-stable@1', 'COMPANY', task, {}, signal);
          const overviewOutput = await invoke('company.read-overview@1', 'COMPANY', task, {}, signal);
          collectEvidence(overviewOutput, collectedEvidence);
          const overview = outputValue(overviewOutput);
          if (overview.company) companies = [overview.company];
          else if (overview.name || overview.linkedinUrl) {
            const companyFields = ['name', 'linkedinUrl', 'industry', 'size', 'headquarters', 'websiteUrl', 'description', 'followersCount', 'observedAt', 'sourceUrl'];
            companies = [Object.fromEntries(companyFields.filter((key) => overview[key] !== undefined).map((key) => [key, overview[key]]))];
          } else if (company.company) companies = [company.company];
        }
        const companyWebsiteOrigin = companies[0]?.websiteUrl ? safeOrigin(companies[0].websiteUrl) : undefined;
        const record = createCollectorRecord({
          taskId: task.taskId, canonicalProfileUrl: candidate.profileUrl,
          identity: identityFrom(profile, candidate), currentRoles: roles,
          experiences: experienceFields.experiences ?? [], education: ((sections.education ?? {}).fields ?? sections.education ?? {}).education ?? [], skills: ((sections.skills ?? {}).fields ?? sections.skills ?? {}).skills ?? [],
          contacts, activities, companies, evidenceRefs: [...new Set([...(candidate.evidenceRefs ?? []), ...evidenceRefs(profile), ...Object.values(sections).flatMap(evidenceRefs), ...collectedEvidence.map((item) => `evidence-${item.contentHash.slice(0, 32)}`)])], operatorEventRefs: [...new Set(operatorEventRefs)], observedAt: now(clock),
        }, companyWebsiteOrigin ? { canonicalCompanyWebsiteOrigin: companyWebsiteOrigin } : {});
        const committed = await taskStore.commitContact({ task: await taskStore.readTask(task.taskId), record, evidence: collectedEvidence });
        task = committed.task;
        await publish(task);
        if (task.counts.completed >= task.plan.targetCount) break;
      }
      task = await taskStore.readTask(task.taskId);
      if (task.status !== 'RUNNING') return task;
      const completed = await transition(task, { ...task, status: 'COMPLETED', controlOwner: 'HUMAN', currentOperator: null, safeNextStep: 'RESULTS' }, 'TASK_COMPLETED', `workflow-complete.${task.taskId}.${task.epoch}`);
      return completed;
    } catch (error) {
      const current = await taskStore.readTask(task.taskId).catch(() => task);
      if (error?.code === 'ABORT_ERR' || error?.code === 'EPOCH_STALE' || isCancelled() || signal?.aborted) throw error;
      if (current.status === 'RUNNING') {
        try { await transition(current, { ...current, status: 'BLOCKED', controlOwner: 'HUMAN', currentOperator: null, blockedReason: stableReason(error), safeNextStep: 'USER_REVIEW' }, 'TASK_BLOCKED', `workflow-blocked.${current.taskId}.${current.epoch}`); } catch { /* original failure remains the signal */ }
      }
      throw error;
    }
  }

  async function invoke(operatorId, phase, task, input, signal = null) {
    const current = await persistExecution(await taskStore.readTask(task.taskId), phase, operatorId);
    const page = await driver.snapshot();
    const pageState = page?.pageState ?? page;
    const invocation = { operatorId, taskId: current.taskId, epoch: current.epoch, planHash: current.planHash, pageType: pageState.pageType, anchorKey: pageState.anchorKey, input };
    const started = driver.handlesOperatorEvents ? null : await eventStore.append(current.taskId, { type: 'OPERATOR_STARTED', payload: { operatorId, phase, epoch: current.epoch }, occurredAt: now(clock) });
    if (started?.eventId) eventRefSink?.push(started.eventId);
    let result;
    try { result = await driver.execute(invocation, { signal: signal ?? new AbortController().signal }); } catch (error) { if (!driver.handlesOperatorEvents) await eventStore.append(current.taskId, { type: 'OPERATOR_FINISHED', payload: { operatorId, status: 'BLOCKED', eventId: started.eventId, errorCode: stableReason(error) }, occurredAt: now(clock) }); throw error; }
    if (!driver.handlesOperatorEvents) {
      const outputEvidence = [...(Array.isArray(result?.evidence) ? result.evidence : []), ...(Array.isArray(result?.result?.evidence) ? result.result.evidence : [])];
      const refs = [...evidenceRefs(outputValue(result)), ...outputEvidence.filter((item) => typeof item?.contentHash === 'string').map((item) => `evidence-${item.contentHash.slice(0, 32)}`)];
      const finished = await eventStore.append(current.taskId, { type: 'OPERATOR_FINISHED', payload: { operatorId, status: outputValue(result).status ?? 'OK', eventId: started.eventId, ...(refs.length ? { evidenceRefs: [...new Set(refs)] } : {}) }, occurredAt: now(clock) });
      if (finished?.eventId) eventRefSink?.push(finished.eventId);
    }
    if (outputValue(result).status !== 'OK') throw workflowError(outputValue(result).blockedReason ?? outputValue(result).status ?? 'OPERATOR_BLOCKED', '算子未成功，已停止自动任务');
    return result;
  }

  async function persistExecution(task, phase, operatorId) {
    const next = { ...task, phase, currentOperator: operatorId, safeNextStep: 'CONTINUE' };
    validateTask(next);
    const written = await taskStore.writeCheckpoint(next); await publish(written); return written;
  }
  async function transition(current, next, eventType, transitionId) { validateTask(next); const written = await taskStore.commitTaskTransition({ taskId: current.taskId, expectedEpoch: current.epoch, transitionId, eventType, nextTask: next, occurredAt: now(clock) }); await publish(written); return written; }
  async function publish(task) { if (typeof onProjection === 'function') await onProjection(task); }
  return Object.freeze({ run });
}

function outputValue(value) { return value?.result && typeof value.result === 'object' ? value.result : (value && typeof value === 'object' ? value : {}); }
function identityFrom(profile, candidate) { const identity = { fullName: profile.fullName ?? candidate.fullName }; for (const key of ['headline', 'location', 'followersCount', 'connectionsCount', 'avatarAvailable']) if (profile[key] !== undefined) identity[key] = profile[key]; return identity; }
function evidenceRefs(value) { return Array.isArray(value?.evidenceRefs) ? value.evidenceRefs.filter((item) => typeof item === 'string') : []; }
function collectEvidence(value, target) { const items = [...(Array.isArray(value?.evidence) ? value.evidence : []), ...(Array.isArray(value?.result?.evidence) ? value.result.evidence : [])]; for (const item of items) if (item && typeof item === 'object' && typeof item.contentHash === 'string') target.push(item); }
function stableReason(error) { return typeof error?.code === 'string' ? error.code : 'OPERATOR_BLOCKED'; }
function workflowError(code, message) { const error = new Error(message); error.code = code; return error; }
function numberValue(value) { return Number.isSafeInteger(value) && value > 0 ? value : 0; }
function safeOrigin(value) { try { const url = new URL(value); return url.origin; } catch { return undefined; } }
function now(clock) { const value = typeof clock === 'function' ? clock() : clock?.now?.(); return typeof value === 'string' ? value : new Date(value ?? Date.now()).toISOString(); }
