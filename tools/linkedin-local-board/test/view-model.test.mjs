import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildTaskDetails,
  deriveTaskStats,
  milestoneSummary,
} from '../public/view-model.js';

const tasks = [
  { id: '1', status: 'COMPLETED', evidenceIds: ['E-1'] },
  { id: '2', status: 'RUNNING', evidenceIds: [] },
  { id: '3', status: 'QUEUED', evidenceIds: [] },
  { id: '4', status: 'BLOCKED', evidenceIds: [] },
  { id: '5', status: 'FAILED', evidenceIds: [] },
  { id: '6', status: 'COMPLETED', evidenceIds: [] },
];

const evidence = [
  {
    id: 'E-1',
    taskId: '1',
    kind: 'SYNTHETIC_FIXTURE',
    reference: 'fixture://e-1',
    summary: 'Synthetic evidence.',
  },
  {
    id: 'E-2',
    taskId: 'other',
    kind: 'SYNTHETIC_FIXTURE',
    reference: 'fixture://e-2',
    summary: 'Other evidence.',
  },
];

test('task statistics are derived from the task list rather than trusted from a snapshot total', () => {
  assert.deepEqual(deriveTaskStats(tasks), {
    total: 6,
    completed: 2,
    running: 1,
    queued: 1,
    blocked: 1,
    failed: 1,
  });
});

test('task details contain only evidence referenced by the selected task', () => {
  const detail = buildTaskDetails('1', tasks, evidence);
  assert.equal(detail.task.id, '1');
  assert.deepEqual(detail.evidence.map((item) => item.id), ['E-1']);
});

test('missing task selection falls back deterministically to the first task', () => {
  const detail = buildTaskDetails('does-not-exist', tasks, evidence);
  assert.equal(detail.task.id, '1');
});

test('milestone summary uses explicit project progress and status counts', () => {
  const project = {
    overallProgress: 75,
    milestones: [
      { status: 'COMPLETE' },
      { status: 'COMPLETE' },
      { status: 'IN_PROGRESS' },
      { status: 'NOT_STARTED' },
    ],
  };
  assert.deepEqual(milestoneSummary(project), {
    progress: 75,
    complete: 2,
    total: 4,
  });
});
