const { campaignStatusSchema } = require('@campaign/shared');
const { campaignTarget } = require('../dist/modules/campaigns/campaigns.machine');
const { taskTransitions } = require('../dist/modules/tasks/tasks.machine');

const campaignExpected = {
  draft: { submit: 'pending_review' },
  pending_review: { approve: 'pending_payment', reject: 'draft' },
  pending_payment: { pay: 'recruiting', cancel: 'cancelled' },
  recruiting: { start: 'running', pause: 'paused', cancel: 'cancelled' },
  running: { reconcile: 'reconciling', pause: 'paused', cancel: 'cancelled' },
  paused: { cancel: 'cancelled' },
  reconciling: { complete: 'completed' },
  completed: {},
  cancelled: {},
};
const campaignActions = ['submit', 'approve', 'reject', 'pay', 'start', 'pause', 'resume', 'cancel', 'reconcile', 'complete'];

test.each(Object.keys(campaignExpected))('campaign transition rules for %s', (status) => {
  for (const action of campaignActions) {
    expect(campaignTarget({ status, previousStatus: null }, action)).toBe(campaignExpected[status][action]);
  }
});
test.each(campaignStatusSchema.options)('paused can only resume to a valid prior state %s', (previousStatus) => {
  expect(campaignTarget({ status: 'paused', previousStatus }, 'resume')).toBe(
    ['recruiting', 'running'].includes(previousStatus) ? previousStatus : undefined,
  );
});

const taskExpected = {
  invited: 'accepted waitlisted declined expired cancelled',
  waitlisted: 'accepted expired cancelled',
  accepted: 'drafting overdue replaced cancelled',
  drafting: 'in_review overdue cancelled',
  in_review: 'ready_to_post changes_requested disputed cancelled',
  changes_requested: 'in_review overdue disputed cancelled',
  ready_to_post: 'posted overdue cancelled',
  posted: 'approved disputed',
  approved: 'paid',
  paid: '',
  overdue: 'accepted drafting changes_requested ready_to_post replaced cancelled',
  disputed: 'in_review changes_requested ready_to_post posted approved cancelled replaced overdue',
  declined: '',
  expired: '',
  replaced: '',
  cancelled: '',
};
test.each(Object.keys(taskExpected))('task transition rules for %s', (status) => {
  expect([...taskTransitions[status]].sort()).toEqual(taskExpected[status].split(' ').filter(Boolean).sort());
});
