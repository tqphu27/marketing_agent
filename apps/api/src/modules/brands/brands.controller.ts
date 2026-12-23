import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Req } from '@nestjs/common';
import { brandSwitchInputSchema, type BrandSwitchInput, addBrandMemberSchema, brandInputSchema, myBrandCreateSchema, brandVerificationRequestSchema, branchInputSchema, type BrandInput, type MyBrandCreate, type BranchInput } from '@campaign/shared';
import { z } from 'zod';
import { ZodBody, type AuthenticatedRequest } from '../../core/http';
import { Roles } from '../auth/access.guard';
import { BrandsService } from './brands.service';

const uuid = new ZodBody(z.uuid());
const branch = new ZodBody(branchInputSchema);

@Roles('brand_owner', 'brand_member')
@Controller('brand')
export class BrandsController {
  constructor(private readonly brands: BrandsService) {}

  @Get('profile')
  profile(@Req() request: AuthenticatedRequest) {
    return this.brands.get(request.session.user.id);
  }

  @Put('profile')
  update(@Body(new ZodBody(brandInputSchema)) input: BrandInput, @Req() request: AuthenticatedRequest) {
    return this.brands.update(request.session.user.id, input);
  }

  @Post('verification')
  @HttpCode(200)
  verify(
    @Body(new ZodBody(brandVerificationRequestSchema)) input: { version: number; fileIds: string[] },
    @Req() request: AuthenticatedRequest,
  ) {
    return this.brands.submitVerification(request.session.user.id, input);
  }

  @Get('branches')
  branches(@Req() request: AuthenticatedRequest) {
    return this.brands.branches(request.session.user.id);
  }

  @Post('branches')
  addBranch(@Body(branch) input: BranchInput, @Req() request: AuthenticatedRequest) {
    return this.brands.saveBranch(request.session.user.id, input);
  }

  @Patch('branches/:id')
  editBranch(@Param('id', uuid) id: string, @Body(branch) input: BranchInput, @Req() request: AuthenticatedRequest) {
    return this.brands.saveBranch(request.session.user.id, input, id);
  }

  @Delete('branches/:id')
  deleteBranch(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.brands.deleteBranch(request.session.user.id, id);
  }

  @Roles('brand_owner')
  @Get('members')
  members(@Req() request: AuthenticatedRequest) {
    return this.brands.members(request.session.user.id);
  }

  @Roles('brand_owner')
  @Post('members')
  invite(@Body(new ZodBody(addBrandMemberSchema)) input: { email: string }, @Req() request: AuthenticatedRequest) {
    return this.brands.addMember(request.session.user.id, input.email);
  }

  @Roles('brand_owner')
  @Delete('members/:id')
  removeMember(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.brands.removeMember(request.session.user.id, id);
  }
}

/** Brands the signed-in user belongs to. Ops and admin may open their own (owner brands come from signup). */
@Controller('me/brands')
export class MyBrandsController {
  constructor(private readonly brands: BrandsService) {}

  @Roles('brand_owner', 'brand_member', 'ops', 'admin')
  @Get()
  async list(@Req() request: AuthenticatedRequest) {
    return { data: await this.brands.mine(request.session.user.id) };
  }

  @Roles('brand_owner', 'ops', 'admin')
  @Post()
  create(@Body(new ZodBody(myBrandCreateSchema)) input: MyBrandCreate, @Req() request: AuthenticatedRequest) {
    return this.brands.createOwn(request.session.user.id, input);
  }
}

/** "Tự duyệt kế hoạch" and "Tự soạn kế hoạch tuần". Every member and staff see them; the service lets only the brand's owner change them. */
@Roles('brand_owner', 'brand_member', 'ops', 'admin')
@Controller('brands/:id')
export class BrandSwitchesController {
  constructor(private readonly brands: BrandsService) {}

  @Get('auto-approve')
  approve(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.brands.switchState(request.session.user, id, 'approve');
  }

  @Put('auto-approve')
  setApprove(@Param('id', uuid) id: string, @Body(new ZodBody(brandSwitchInputSchema)) input: BrandSwitchInput, @Req() request: AuthenticatedRequest) {
    return this.brands.setSwitch(request.session.user, id, 'approve', input);
  }

  @Get('auto-plan')
  plan(@Param('id', uuid) id: string, @Req() request: AuthenticatedRequest) {
    return this.brands.switchState(request.session.user, id, 'plan');
  }

  @Put('auto-plan')
  setPlan(@Param('id', uuid) id: string, @Body(new ZodBody(brandSwitchInputSchema)) input: BrandSwitchInput, @Req() request: AuthenticatedRequest) {
    return this.brands.setSwitch(request.session.user, id, 'plan', input);
  }
}
