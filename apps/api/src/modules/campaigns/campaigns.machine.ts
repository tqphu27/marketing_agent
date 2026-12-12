import type { CampaignAction, CampaignStatus, Role } from '@campaign/shared';
import { conflict } from '../../core/domain-error';

type CampaignState = { status: CampaignStatus; previousStatus: CampaignStatus | null };
export type CampaignTransition = 'submit' | 'approve' | 'reject' | 'pay' | 'pause' | 'resume' | 'cancel' | 'start' | 'reconcile' | 'complete';

export const campaignTransitions: Record<CampaignTransition, Partial<Record<CampaignStatus, CampaignStatus>>> = {
  submit: { draft: 'pending_review' },
  approve: { pending_review: 'pending_payment' },
  reject: { pending_review: 'draft' },
  pay: { pending_payment: 'recruiting' },
  pause: { recruiting: 'paused', running: 'paused' },
  resume: {},
  cancel: { pending_payment: 'cancelled', recruiting: 'cancelled', running: 'cancelled', paused: 'cancelled' },
  start: { recruiting: 'running' },
  reconcile: { running: 'reconciling' },
  complete: { reconciling: 'completed' },
};

export function campaignTarget(state: CampaignState, action: CampaignTransition): CampaignStatus | undefined {
  if (action === 'resume') {
    if (state.status === 'paused' && (state.previousStatus === 'recruiting' || state.previousStatus === 'running')) {
      return state.previousStatus;
    }
    return undefined;
  }
  return campaignTransitions[action][state.status];
}

const brandRoles: Role[] = ['brand_owner', 'brand_member'];
const ownerRoles: Role[] = ['brand_owner', 'admin'];
const opsRoles: Role[] = ['ops', 'admin'];
const editRoles: Role[] = [...brandRoles, 'admin'];
const actionRoles: Record<CampaignAction, Role[]> = {
  edit: editRoles, submit: editRoles, approve: opsRoles, reject: opsRoles,
  pay: ownerRoles, cancel: ownerRoles, pause: editRoles, resume: editRoles, duplicate: editRoles,
};

export function allowedCampaignActions(state: CampaignState, role: Role, verified: boolean): CampaignAction[] {
  return (Object.keys(actionRoles) as CampaignAction[]).filter((action) => {
    if (!actionRoles[action].includes(role)) return false;
    if (action === 'duplicate') return true;
    if (action === 'edit') return state.status === 'draft';
    if (action === 'submit' && !verified) return false;
    return campaignTarget(state, action) !== undefined;
  });
}

export function requireCampaignTarget(state: CampaignState, action: CampaignTransition): CampaignStatus {
  const target = campaignTarget(state, action);
  if (!target) throw conflict('Trạng thái hiện tại không cho phép thực hiện thao tác này.');
  return target;
}
