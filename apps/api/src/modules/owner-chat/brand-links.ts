import { Controller, Delete, Get, HttpCode, Injectable, Param, Put, Req } from '@nestjs/common';
import { brandLinksSchema } from '@campaign/shared';
import { z } from 'zod';
import { Database } from '../../core/database';
import { ApiError, ZodBody, type AuthenticatedRequest } from '../../core/http';
import { Roles } from '../auth/access.guard';

const uuid = new ZodBody(z.uuid());
const missing = () => new ApiError(404, 'NOT_FOUND', 'Không tìm thấy thương hiệu trong tài khoản của bạn.');

@Injectable()
export class BrandLinks {
  constructor(private readonly database: Database) {}

  private async owned(brandId: string, userId: string) {
    if (!await this.database.brandMember.findFirst({ where: { brandId, userId, role: 'brand_owner' }, select: { userId: true } })) {
      throw missing();
    }
  }

  async list(brandId: string, userId: string) {
    await this.owned(brandId, userId);
    const [brands, links] = await Promise.all([
      this.database.brand.findMany({
        where: { id: { not: brandId }, members: { some: { userId } } },
        select: { id: true, name: true }, orderBy: { name: 'asc' },
      }),
      this.database.brandLink.findMany({ where: { fromBrandId: brandId }, select: { toBrandId: true } }),
    ]);
    return brandLinksSchema.parse(brands.map((brand) => ({ ...brand, linked: links.some((link) => link.toBrandId === brand.id) })));
  }

  async add(fromBrandId: string, toBrandId: string, userId: string) {
    await this.owned(fromBrandId, userId);
    if (fromBrandId === toBrandId) throw new ApiError(422, 'SAME_BRAND', 'Chọn một thương hiệu khác để liên kết.');
    if (!await this.database.brandMember.findFirst({ where: { brandId: toBrandId, userId }, select: { userId: true } })) throw missing();
    await this.database.brandLink.upsert({
      where: { fromBrandId_toBrandId: { fromBrandId, toBrandId } },
      create: { fromBrandId, toBrandId, enabledById: userId },
      update: { enabledById: userId },
    });
  }

  async remove(fromBrandId: string, toBrandId: string, userId: string) {
    await this.owned(fromBrandId, userId);
    await this.database.brandLink.deleteMany({ where: { fromBrandId, toBrandId } });
  }

  async context(fromBrandId: string) {
    const links = await this.database.brandLink.findMany({
      where: { fromBrandId }, orderBy: { toBrandId: 'asc' },
      select: {
        enabledById: true, toBrandId: true,
        fromBrand: { select: { members: { where: { role: 'brand_owner' }, select: { userId: true } } } },
        toBrand: { select: {
          name: true, members: { select: { userId: true } },
          branches: { where: { archivedAt: null }, orderBy: { id: 'asc' }, select: { address: true }, take: 10 },
          menuItems: { where: { archivedAt: null }, orderBy: { name: 'asc' }, select: { name: true }, take: 60 },
          brandMaterials: { orderBy: { key: 'asc' }, select: { text: true }, take: 10 },
        } },
      },
    });
    const available = links
      .filter(({ fromBrand, toBrand, enabledById }) => fromBrand.members.some((row) => row.userId === enabledById)
        && toBrand.members.some((row) => row.userId === enabledById))
      .slice(0, 10);
    const profile = available.map(({ toBrand: brand }) => ({
        ten: brand.name, mon: brand.menuItems.map(({ name }) => name),
        dia_chi: brand.branches.map(({ address }) => address), chuyen: brand.brandMaterials.map(({ text }) => text.slice(0, 400)),
      }));
    return { ids: new Set(available.map((link) => link.toBrandId)), text: profile.length ? JSON.stringify(profile) : null };
  }
}

@Roles('brand_owner')
@Controller('brands/:brandId/links')
export class BrandLinksController {
  constructor(private readonly links: BrandLinks) {}

  @Get()
  list(@Param('brandId', uuid) brandId: string, @Req() request: AuthenticatedRequest) {
    return this.links.list(brandId, request.session.user.id);
  }

  @Put(':targetId')
  @HttpCode(204)
  add(@Param('brandId', uuid) brandId: string, @Param('targetId', uuid) targetId: string, @Req() request: AuthenticatedRequest) {
    return this.links.add(brandId, targetId, request.session.user.id);
  }

  @Delete(':targetId')
  @HttpCode(204)
  remove(@Param('brandId', uuid) brandId: string, @Param('targetId', uuid) targetId: string, @Req() request: AuthenticatedRequest) {
    return this.links.remove(brandId, targetId, request.session.user.id);
  }
}
