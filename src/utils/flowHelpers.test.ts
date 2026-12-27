import assert from 'node:assert/strict';
import test from 'node:test';
import {
  INITIAL_EXECUTIONS,
  INITIAL_TEMPLATES,
  INITIAL_WORKFLOWS,
} from '../data/mockData';
import {
  calculatePlanPrice,
  computeExecutionSummary,
  computeWorkflowStats,
  detectCodeLanguage,
  filterTemplates,
  filterWorkflows,
  formatCompactCount,
  getAgentDemoReply,
  validateWorkflowName,
} from './flowHelpers';

test('computeWorkflowStats aggregates totals and active counts', () => {
  const stats = computeWorkflowStats(INITIAL_WORKFLOWS);
  assert.equal(stats.total, INITIAL_WORKFLOWS.length);
  assert.equal(stats.active + stats.inactive, stats.total);
  assert.ok(stats.totalExecutions > 5000);
  assert.ok(stats.avgSuccessRate > 95);
});

test('formatCompactCount formats thousands and millions cleanly', () => {
  assert.equal(formatCompactCount(450), '450');
  assert.equal(formatCompactCount(8500), '8.5K');
  assert.equal(formatCompactCount(1200000), '1.2M');
});

test('filterWorkflows filters by query and active status', () => {
  const active = filterWorkflows(INITIAL_WORKFLOWS, '', 'active');
  assert.ok(active.every((w) => w.active));
  const gmail = filterWorkflows(INITIAL_WORKFLOWS, 'email', 'all');
  assert.equal(gmail[0]?.id, 'wf-email-ai');
});

test('filterTemplates supports category and favorites filters', () => {
  const favs = filterTemplates(INITIAL_TEMPLATES, '', 'favorites');
  assert.ok(favs.length >= 2);
  const ai = filterTemplates(INITIAL_TEMPLATES, '', 'ai');
  assert.ok(ai.every((t) => t.category === 'ai'));
});

test('computeExecutionSummary reports counts and averages accurately', () => {
  const summary = computeExecutionSummary(INITIAL_EXECUTIONS);
  assert.equal(summary.total, INITIAL_EXECUTIONS.length);
  assert.equal(
    summary.counts.success +
      summary.counts.running +
      summary.counts.waiting +
      summary.counts.failed,
    summary.total
  );
  assert.ok(summary.avgDuration > 0);
});

test('calculatePlanPrice applies 20% yearly discount cleanly', () => {
  assert.equal(calculatePlanPrice(0, 'yearly'), 0);
  assert.equal(calculatePlanPrice(9.99, 'monthly'), 9.99);
  assert.equal(calculatePlanPrice(9.99, 'yearly'), 7.99);
  assert.equal(calculatePlanPrice(100, 'yearly'), 80);
});

test('validateWorkflowName catches empty and short names', () => {
  assert.ok(validateWorkflowName('  '));
  assert.ok(validateWorkflowName('ab'));
  assert.equal(validateWorkflowName('AI Email Assistant'), null);
});

test('getAgentDemoReply and detectCodeLanguage work deterministically', () => {
  const reply = getAgentDemoReply('Check refund email', 'Support Bot', 'GPT-4o');
  assert.ok(reply.includes('Support Bot'));
  assert.equal(detectCodeLanguage('pipeline.py'), 'Python');
  assert.equal(detectCodeLanguage('deploy.sh'), 'Bash');
  assert.equal(detectCodeLanguage('schema.sql'), 'SQL');
});
