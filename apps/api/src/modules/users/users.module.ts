import { Injectable, Module } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Database } from '../../core/database';

const publicUserSelect = {
  id: true, name: true, phone: true, email: true, role: true, status: true,
} satisfies Prisma.UserSelect;

@Injectable()
class UsersRepository {
  constructor(private readonly database: Database) {}

  transaction<T>(run: (tx: Prisma.TransactionClient) => Promise<T>) {
    return this.database.$transaction(run);
  }

  get(id: string, tx: Prisma.TransactionClient = this.database) {
    return tx.user.findUnique({ where: { id }, select: { ...publicUserSelect, version: true } });
  }

  async page(page: number, pageSize: number) {
    const [data, total] = await this.database.$transaction([
      this.database.user.findMany({
        select: { ...publicUserSelect, version: true }, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: (page - 1) * pageSize, take: pageSize,
      }),
      this.database.user.count(),
    ]);
    return { data, meta: { page, pageSize, total } };
  }

  async update(tx: Prisma.TransactionClient, id: string, version: number, data: Prisma.UserUpdateManyMutationInput) {
    const result = await tx.user.updateMany({
      where: { id, version }, data: { ...data, version: { increment: 1 } },
    });
    return result.count === 1;
  }

  listOps(tx: Prisma.TransactionClient = this.database) {
    return tx.user.findMany({
      where: { role: { in: ['ops', 'admin'] }, status: { in: ['active', 'warned'] } }, select: { id: true },
    });
  }

  findByIdentifier(identifier: string, tx: Prisma.TransactionClient = this.database) {
    return tx.user.findUnique({
      where: identifier.includes('@') ? { email: identifier } : { phone: identifier },
      select: publicUserSelect,
    });
  }

  create(data: Prisma.UserCreateInput, tx: Prisma.TransactionClient = this.database) {
    return tx.user.create({ data, select: publicUserSelect });
  }
}

@Injectable()
export class UsersService {
  constructor(private readonly repository: UsersRepository) {}

  transaction<T>(run: (tx: Prisma.TransactionClient) => Promise<T>) {
    return this.repository.transaction(run);
  }

  get(id: string, tx?: Prisma.TransactionClient) {
    return this.repository.get(id, tx);
  }

  page(page: number, pageSize: number) {
    return this.repository.page(page, pageSize);
  }

  update(tx: Prisma.TransactionClient, id: string, version: number, data: Prisma.UserUpdateManyMutationInput) {
    return this.repository.update(tx, id, version, data);
  }

  async opsUserIds(tx?: Prisma.TransactionClient) {
    return (await this.repository.listOps(tx)).map(({ id }) => id);
  }

  findByIdentifier(identifier: string, tx?: Prisma.TransactionClient) {
    return this.repository.findByIdentifier(identifier, tx);
  }

  create(data: Prisma.UserCreateInput, tx: Prisma.TransactionClient) {
    return this.repository.create(data, tx);
  }
}

@Module({ providers: [UsersRepository, UsersService], exports: [UsersService] })
export class UsersModule {}
