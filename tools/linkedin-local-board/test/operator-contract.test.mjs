import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  canFollow,
  explainFollow,
  normalizeOperatorContract,
  parseSkillFrontmatter,
  satisfiesEnsures,
  satisfiesRequires,
} from '../../../packages/agent-contracts/scripts/operator-contract.mjs';
import { createTaskPlan } from '../collector-v3-contract.mjs';
import { OPERATOR_REGISTRY, operatorContract, validateOperatorInvocation } from '../operator-registry.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CONTRACT_DIR = path.resolve(HERE, '../../../packages/agent-contracts/operators/linkedin/profile.enter-standard');
const OPERATOR_ID = 'profile.enter-standard@1';
const PROFILE_URL = 'https://www.linkedin.com/in/fixture-person/';

async function readJson(relative) {
  return JSON.parse(await readFile(path.join(CONTRACT_DIR, relative), 'utf8'));
}

async function readContractFrontmatter() {
  const file = path.join(CONTRACT_DIR, 'SKILL.md');
  return parseSkillFrontmatter(await readFile(file, 'utf8'), file);
}

function fixtureTask() {
  const task = createTaskPlan({
    taskId: 'operator-contract-task',
    search: { keyword: 'industrial automation', title: 'Director', location: 'Shenzhen' },
    scope: ['ABOUT', 'EXPERIENCE'], targetCount: 1, activityLimit: 2,
  }, { now: '2026-09-02T01:00:00.000Z' });
  return {
    ...task,
    status: 'RUNNING', controlOwner: 'AUTOMATION', epoch: 1, phase: 'PROFILE_ENTRY',
    candidateQueue: [{ profileUrl: PROFILE_URL, fullName: 'Fixture Person', rank: 1, page: 1, observedAt: '2026-09-02T01:00:00.000Z', sourceUrl: 'https://www.linkedin.com/search/results/people/', evidenceRefs: ['fixture-candidate'] }],
    currentContact: { profileUrl: PROFILE_URL },
    counts: { target: 1, discovered: 1, completed: 0, failed: 0, blocked: 0 },
    safeNextStep: 'PROFILE',
  };
}

// Contracts of operators that have not been migrated yet, written out by hand
// so composability can be exercised in both directions without migrating them.
const READ_SECTION_CONTRACT = {
  requires: { page_type: ['PROFILE'], anchor: 'PROFILE_SECTION' },
  ensures: { page_type: 'PROFILE', anchors: ['PROFILE_SECTION', 'CONTACT_INFO_TRIGGER', 'ACTIVITY_LINK', 'COMPANY_LINK'] },
};
const SEARCH_APPLY_CONTRACT = {
  requires: { page_type: ['AUTHENTICATED', 'SEARCH_RESULTS'], anchor: 'SEARCH_FORM' },
  ensures: { page_type: 'SEARCH_RESULTS', anchors: ['RESULTS_LIST', 'RESULTS_PAGINATION', 'RESULTS_QUEUE', 'PROFILE_LINK'] },
};
const READ_CONTACT_CONTRACT = {
  requires: { page_type: ['CONTACT_INFO'], anchor: 'CONTACT_INFO_DIALOG' },
  ensures: { page_type: 'CONTACT_INFO', anchors: ['CONTACT_INFO_DIALOG'] },
};

test('the migrated operator declares requires/ensures identically in SKILL.md and in the runtime registry', async () => {
  const metadata = await readContractFrontmatter();
  assert.equal(metadata.operator_id, OPERATOR_ID);
  assert.equal(metadata.security_class, OPERATOR_REGISTRY[OPERATOR_ID].securityClass);
  const declared = normalizeOperatorContract(metadata, OPERATOR_ID);
  assert.notEqual(declared, null);
  assert.deepEqual(operatorContract(OPERATOR_ID), {
    requires: { page_type: declared.requires.page_type, anchor: declared.requires.anchor },
    ensures: { page_type: declared.ensures.page_type, anchors: declared.ensures.anchors },
  });
  assert.deepEqual(declared.requires.page_type, OPERATOR_REGISTRY[OPERATOR_ID].allowedPageTypes);
  assert.equal(declared.requires.anchor, OPERATOR_REGISTRY[OPERATOR_ID].anchor);
  assert.equal(declared.ensures.anchors.includes('PROFILE_LINK'), false, 'the profile page has no search-card profile link anchor');
});

test('canFollow decides composability from declarations alone, and says no when the page state cannot line up', async () => {
  const enter = operatorContract(OPERATOR_ID);

  assert.equal(canFollow(enter, READ_SECTION_CONTRACT), true);
  assert.equal(canFollow(SEARCH_APPLY_CONTRACT, enter), true);

  // search.apply@1 ends on SEARCH_RESULTS; profile.read-section@1 requires PROFILE.
  assert.equal(canFollow(SEARCH_APPLY_CONTRACT, READ_SECTION_CONTRACT), false);
  assert.deepEqual(explainFollow(SEARCH_APPLY_CONTRACT, READ_SECTION_CONTRACT).length, 2);

  // profile.enter-standard@1 ends on PROFILE; profile.read-contact-info@1 needs CONTACT_INFO.
  assert.equal(canFollow(enter, READ_CONTACT_CONTRACT), false);

  // Page type lines up but the anchor does not survive the navigation.
  assert.equal(canFollow(enter, enter), false);
  assert.match(explainFollow(enter, enter).join(' '), /anchor/u);

  // Reverse direction is not symmetric.
  assert.equal(canFollow(READ_SECTION_CONTRACT, SEARCH_APPLY_CONTRACT), false);
});

test('canFollow refuses to guess for operators that have not declared a contract', () => {
  const enter = operatorContract(OPERATOR_ID);
  for (const id of ['results.read@1', 'company.enter@1', 'evidence.commit@1']) {
    assert.equal(operatorContract(id), null, `${id} is not migrated yet`);
    assert.throws(() => canFollow(enter, { requires: OPERATOR_REGISTRY[id].requires }), (error) => error.code === 'OPERATOR_CONTRACT_INCOMPLETE');
  }
  assert.throws(() => canFollow({}, enter), (error) => error.code === 'OPERATOR_CONTRACT_INCOMPLETE');
});

test('the success fixture passes the real registry invocation and output contract', async () => {
  const fixture = await readJson('fixtures/success.json');
  assert.equal(fixture.operator_id, OPERATOR_ID);
  const contract = operatorContract(OPERATOR_ID);
  const task = fixtureTask();
  const definition = OPERATOR_REGISTRY[OPERATOR_ID];

  assert.equal(satisfiesRequires(contract, fixture.given.page_state), true);
  const invocation = {
    operatorId: OPERATOR_ID,
    taskId: task.taskId,
    epoch: task.epoch,
    planHash: task.planHash,
    pageType: fixture.given.page_state.pageType,
    anchorKey: fixture.given.page_state.anchorKey,
    input: fixture.given.input,
  };
  assert.doesNotThrow(() => validateOperatorInvocation(invocation, fixture.given.page_state, task));
  assert.doesNotThrow(() => definition.outputSchema.validate(fixture.expect.output, { task, pageState: fixture.given.page_state }));
  assert.equal(satisfiesEnsures(contract, fixture.expect.output.after), true);
});

test('the blocked fixture is rejected before any action, with INVALID_PAGE_STATE', async () => {
  const fixture = await readJson('fixtures/blocked.json');
  const contract = operatorContract(OPERATOR_ID);
  const task = fixtureTask();

  assert.equal(satisfiesRequires(contract, fixture.given.page_state), false);
  assert.equal(fixture.expect.output, null);
  assert.deepEqual(fixture.expect.actions_performed, []);
  assert.throws(() => validateOperatorInvocation({
    operatorId: OPERATOR_ID,
    taskId: task.taskId,
    epoch: task.epoch,
    planHash: task.planHash,
    pageType: fixture.given.page_state.pageType,
    anchorKey: fixture.given.page_state.anchorKey,
    input: fixture.given.input,
  }, fixture.given.page_state, task), (error) => error.code === fixture.expect.error_code);
});

test('the after snapshot is bound to ensures instead of reusing the precondition anchor', async () => {
  const fixture = await readJson('fixtures/success.json');
  const definition = OPERATOR_REGISTRY[OPERATOR_ID];
  const task = fixtureTask();
  const context = { task, pageState: fixture.given.page_state };
  const output = fixture.expect.output;

  // The old model forced after.anchorKey === before.anchorKey. That state is
  // unreachable in a browser and is now rejected.
  assert.throws(
    () => definition.outputSchema.validate({ ...output, after: { ...output.after, anchorKey: 'PROFILE_LINK' } }, context),
    /anchor|锚点/u,
  );
  // The old model also allowed after.pageType to stay on the search page.
  assert.throws(
    () => definition.outputSchema.validate({ ...output, after: { ...output.after, pageType: 'SEARCH_RESULTS', currentUrl: 'https://www.linkedin.com/search/results/people/' } }, context),
    /pageType|页面/u,
  );
  // An anchor outside the declared set is rejected even on the right page.
  assert.throws(
    () => definition.outputSchema.validate({ ...output, after: { ...output.after, anchorKey: 'RESULTS_LIST' } }, context),
    /anchor|锚点/u,
  );
  // Every declared anchor is accepted.
  for (const anchorKey of definition.ensures.anchors) {
    assert.doesNotThrow(() => definition.outputSchema.validate({ ...output, after: { ...output.after, anchorKey } }, context));
  }
});

test('a blocked run must stay inside requires and may not advertise the ensures state', async () => {
  const fixture = await readJson('fixtures/success.json');
  const definition = OPERATOR_REGISTRY[OPERATOR_ID];
  const context = { task: fixtureTask(), pageState: fixture.given.page_state };
  const blocked = {
    result: { profileUrl: PROFILE_URL, status: 'BLOCKED', blockedReason: 'NO_PROGRESS', evidenceRefs: [] },
    errorCode: 'NO_PROGRESS',
    evidenceRefs: [],
    evidence: [],
    before: fixture.expect.output.before,
    after: fixture.expect.output.before,
  };
  assert.doesNotThrow(() => definition.outputSchema.validate(blocked, context));
  assert.throws(
    () => definition.outputSchema.validate({ ...blocked, after: fixture.expect.output.after }, context),
    /requires|锚点|页面/u,
  );
});

test('operators that were not migrated keep their previous after-snapshot behaviour', () => {
  for (const [id, definition] of Object.entries(OPERATOR_REGISTRY)) {
    if (id === OPERATOR_ID) continue;
    assert.equal(definition.ensures, null, `${id} must stay unmigrated in this step`);
    assert.deepEqual(definition.requires, { pageTypes: definition.allowedPageTypes, anchor: definition.anchor });
  }
  const results = OPERATOR_REGISTRY['results.read@1'];
  const snapshot = { pageType: 'SEARCH_RESULTS', anchorKey: 'RESULTS_LIST', currentUrl: 'https://www.linkedin.com/search/results/people/', targetUrl: null };
  assert.doesNotThrow(() => results.outputSchema.validate({
    result: { discoveredCandidates: [] }, errorCode: null, evidenceRefs: [], before: snapshot, after: snapshot,
  }));
});
