import type { TaskAction, TaskStatus } from '@campaign/shared';

export const slotStates: TaskStatus[] = [
  'accepted', 'drafting', 'in_review', 'changes_requested', 'ready_to_post', 'posted', 'approved', 'paid', 'overdue', 'disputed',
];
export const activeStates = slotStates.filter((status) => !['approved', 'paid'].includes(status));

export const taskTransitions: Record<TaskStatus, TaskStatus[]> = {
  invited: ['accepted', 'waitlisted', 'declined', 'expired', 'cancelled'],
  waitlisted: ['accepted', 'expired', 'cancelled'],
  accepted: ['drafting', 'overdue', 'replaced', 'cancelled'],
  drafting: ['in_review', 'overdue', 'cancelled'],
  in_review: ['ready_to_post', 'changes_requested', 'disputed', 'cancelled'],
  changes_requested: ['in_review', 'overdue', 'disputed', 'cancelled'],
  ready_to_post: ['posted', 'overdue', 'cancelled'],
  posted: ['approved', 'disputed'],
  approved: ['paid'],
  paid: [],
  overdue: ['accepted', 'drafting', 'changes_requested', 'ready_to_post', 'replaced', 'cancelled'],
  disputed: ['in_review', 'changes_requested', 'ready_to_post', 'posted', 'approved', 'cancelled', 'replaced', 'overdue'],
  declined: [],
  expired: [],
  replaced: [],
  cancelled: [],
};

export function creatorActions(status: TaskStatus, context: { invitationOpen: boolean; allowsSubmissions: boolean }): TaskAction[] {
  switch (status) {
    case 'invited': return context.invitationOpen ? ['accept', 'decline'] : [];
    case 'accepted': return context.allowsSubmissions ? ['start'] : [];
    case 'drafting': return context.allowsSubmissions ? ['submit_draft'] : [];
    case 'in_review': return ['open_dispute'];
    case 'changes_requested': return context.allowsSubmissions ? ['submit_draft', 'open_dispute'] : ['open_dispute'];
    case 'ready_to_post': return context.allowsSubmissions ? ['post_link'] : [];
    case 'posted': return ['submit_metrics', 'open_dispute'];
    default: return [];
  }
}
