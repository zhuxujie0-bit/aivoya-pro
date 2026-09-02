/**
 * Run one operator fixture at the contract layer, with no browser.
 *
 * What this actually executes, and nothing more:
 *   1. the operator's own `inputSchema.validate` on the fixture input;
 *   2. the declared precondition (`satisfiesRequires`) against the fixture's
 *      page state — the same check that produces INVALID_PAGE_STATE at runtime;
 *   3. the operator's own `outputSchema.validate` on the expected output, which
 *      includes the `ensures` snapshot check for migrated operators.
 *
 * It does NOT open a page, click anything, or reach LinkedIn. A pass therefore
 * means "the declared contract accepts this fixture", not "the operator works
 * against the live site". The page states that difference explicitly; a fixture
 * runner that let people read it the other way would be worse than none.
 */

import { getOperatorDefinition, operatorContract } from '../operator-registry.mjs';
import { satisfiesRequires } from '../../../packages/agent-contracts/scripts/operator-contract.mjs';

export const RUN_KIND = 'CONTRACT_ONLY';

function step(name, run) {
  try {
    const detail = run();
    return { name, status: 'PASS', detail: detail ?? null };
  } catch (error) {
    return { name, status: 'FAIL', detail: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * @param {object} fixture parsed fixture JSON (operator_id / given / expect)
 * @returns {{kind: string, operatorId: string, outcome: string, steps: Array, verdict: string}}
 */
export function runFixture(fixture, deps = {}) {
  if (!fixture || typeof fixture !== 'object') throw new TypeError('INVALID_FIXTURE: fixture 必须是对象');
  const lookupDefinition = deps.getOperatorDefinition ?? getOperatorDefinition;
  const lookupContract = deps.operatorContract ?? operatorContract;
  const operatorId = fixture.operator_id;
  const definition = lookupDefinition(operatorId);
  const contract = lookupContract(operatorId);
  const given = fixture.given ?? {};
  const expect = fixture.expect ?? {};
  const steps = [];

  steps.push(step('输入 schema 校验', () => {
    definition.inputSchema.validate(given.input);
    return '输入被算子 inputSchema 接受';
  }));

  const pageState = given.page_state ?? null;
  const preconditionHolds = contract ? satisfiesRequires(contract, pageState) : null;
  steps.push(step('前置条件 requires', () => {
    if (!contract) throw new Error('OPERATOR_CONTRACT_INCOMPLETE: 该算子未声明 requires/ensures，无法静态判定前置条件');
    const expectedBlocked = expect.error_code === 'INVALID_PAGE_STATE';
    if (preconditionHolds === expectedBlocked) {
      throw new Error(preconditionHolds
        ? `fixture 期望 INVALID_PAGE_STATE，但 page_state 满足 requires（${pageState?.pageType}/${pageState?.anchorKey}）`
        : `page_state 不满足 requires：需要 ${contract.requires.page_type.join('/')} + ${contract.requires.anchor}，实际 ${pageState?.pageType}/${pageState?.anchorKey}`);
    }
    return preconditionHolds
      ? `page_state ${pageState.pageType}/${pageState.anchorKey} 满足 requires`
      : `page_state ${pageState?.pageType}/${pageState?.anchorKey} 不满足 requires，与 fixture 期望的 INVALID_PAGE_STATE 一致`;
  }));

  steps.push(step('输出 schema 校验', () => {
    if (expect.output === null || expect.output === undefined) {
      if (expect.error_code) return `fixture 期望以 ${expect.error_code} 结束，没有输出可校验`;
      throw new Error('fixture 既没有 output 也没有 error_code');
    }
    // The output validator checks every URL against the authorized target set.
    // The fixture's own page_state carries that set, so authorization is taken
    // from the fixture rather than waived.
    definition.outputSchema.validate(expect.output, { pageState: given.page_state });
    return '期望输出被算子 outputSchema 接受（含目标白名单与 ensures 落点校验）';
  }));

  const verdict = steps.every((entry) => entry.status === 'PASS') ? 'PASS' : 'FAIL';
  return {
    kind: RUN_KIND,
    operatorId,
    outcome: typeof fixture.outcome === 'string' ? fixture.outcome : null,
    steps,
    verdict,
    disclaimer: '契约层实跑：只执行 schema 与前置条件判定，不打开浏览器、不访问 LinkedIn。',
  };
}
