import { Body, Controller, Get, HttpCode, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Role } from '@prisma/client';

import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { Public } from '../auth/public.decorator';
import { Roles } from '../auth/roles.decorator';
import { OpenCaseGuard } from '../common/open-case.guard';
import { ZodBody } from '../common/zod-validation.pipe';
import { type SaveAnswerDto, saveAnswerSchema } from './dto';
import { QuestionnaireService } from './questionnaire.service';

/** Architect side: readiness of the case and every partner reaction (SEC-5). */
@UseGuards(OpenCaseGuard)
@Roles(Role.architect, Role.admin)
@Controller('partnerships/:partnershipId/questionnaire')
export class QuestionnaireController {
  constructor(private readonly questionnaire: QuestionnaireService) {}

  @Get()
  summary(@CurrentUser() user: AuthUser, @Param('partnershipId') partnershipId: string) {
    return this.questionnaire.summary(user, partnershipId);
  }

  @Get('reactions')
  reactions(@CurrentUser() user: AuthUser, @Param('partnershipId') partnershipId: string) {
    return this.questionnaire.reactions(user, partnershipId);
  }

  @Get('divergences')
  divergences(@CurrentUser() user: AuthUser, @Param('partnershipId') partnershipId: string) {
    return this.questionnaire.divergences(user, partnershipId);
  }

  @Post(':partnerId/rotate')
  @HttpCode(200)
  rotate(
    @CurrentUser() user: AuthUser,
    @Param('partnershipId') partnershipId: string,
    @Param('partnerId') partnerId: string,
  ) {
    return this.questionnaire.rotate(user, partnershipId, partnerId);
  }
}

/**
 * Partner side (ADR 0004): the secret token in the path is the whole
 * authorization — no JWT, no CSRF, no account. Every route resolves exactly
 * one partner's questionnaire; a wrong token is indistinguishable from a
 * deleted one. Rate-limited independently of the authenticated API.
 */
@Public()
@Throttle({ default: { limit: 120, ttl: 60_000 } })
@Controller('public/questionnaire')
export class PublicQuestionnaireController {
  constructor(private readonly questionnaire: QuestionnaireService) {}

  @Get(':token')
  cabinet(@Param('token') token: string) {
    return this.questionnaire.cabinet(token);
  }

  @Patch(':token/answers/:questionId')
  saveAnswer(
    @Param('token') token: string,
    @Param('questionId') questionId: string,
    @Body(new ZodBody(saveAnswerSchema)) dto: SaveAnswerDto,
  ) {
    return this.questionnaire.saveAnswer(token, questionId, dto);
  }

  @Post(':token/submit')
  @HttpCode(200)
  submit(@Param('token') token: string) {
    return this.questionnaire.submit(token);
  }
}
