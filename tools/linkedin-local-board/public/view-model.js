const TASK_STATUSES = ['COMPLETED', 'RUNNING', 'QUEUED', 'BLOCKED', 'FAILED'];

export function deriveTaskStats(tasks) {
  const counts = Object.fromEntries(TASK_STATUSES.map((status) => [status, 0]));
  for (const task of tasks) {
    if (Object.hasOwn(counts, task.status)) {
      counts[task.status] += 1;
    }
  }
  return {
    total: tasks.length,
    completed: counts.COMPLETED,
    running: counts.RUNNING,
    queued: counts.QUEUED,
    blocked: counts.BLOCKED,
    failed: counts.FAILED,
  };
}

export function buildTaskDetails(selectedId, tasks, evidence) {
  const task = tasks.find((candidate) => candidate.id === selectedId) ?? tasks[0] ?? null;
  if (!task) return { task: null, evidence: [] };
  const referenced = new Set(task.evidenceIds);
  return {
    task,
    evidence: evidence.filter((item) => referenced.has(item.id)),
  };
}

export function milestoneSummary(project) {
  return {
    progress: project.overallProgress,
    complete: project.milestones.filter((item) => item.status === 'COMPLETE').length,
    total: project.milestones.length,
  };
}
