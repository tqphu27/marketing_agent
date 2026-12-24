import type { Prisma } from '@prisma/client';

/** A post by any id an outside app is given for it: the plan's (`xem_ke_hoach`), the queue's (its idea) or the results' (its content). */
export const byPostCode = (id: string): Prisma.PlanItemWhereInput => ({ OR: [{ id }, { ideaId: id }, { content: { id } }] });
