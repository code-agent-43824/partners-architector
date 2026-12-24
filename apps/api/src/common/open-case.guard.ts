import {
  type CanActivate,
  ConflictException,
  type ExecutionContext,
  Injectable,
} from '@nestjs/common';
import { PartnershipStatus, SessionStatus } from '@prisma/client';

import type { AuthUser } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { canAccessOwned } from './ownership';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

interface CaseRequest {
  method: string;
  params: Record<string, string | undefined>;
  user: AuthUser;
}

export function archivedError(): ConflictException {
  return new ConflictException({ message: 'The partnership is archived', code: 'archived' });
}

export function sessionCompletedError(): ConflictException {
  return new ConflictException({
    message: 'The session is completed',
    code: 'session_completed',
  });
}

/**
 * Keeps closed cases as they are: nothing inside an archived partnership can be
 * changed, nor can the blocks of a completed session. Reading stays possible.
 * Whether the case exists and belongs to the user is left to the services, and
 * so is a session completed after this check (ScenarioService.inOpenSession).
 */
@Injectable()
export class OpenCaseGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const { method, params, user } = context.switchToHttp().getRequest<CaseRequest>();
    if (SAFE_METHODS.has(method) || !params.partnershipId) {
      return true;
    }
    const partnership = await this.prisma.partnership.findUnique({
      where: { id: params.partnershipId },
      select: { ownerAccountId: true, status: true },
    });
    if (!partnership || !canAccessOwned(user, partnership.ownerAccountId)) {
      return true;
    }
    if (partnership.status === PartnershipStatus.archived) {
      throw archivedError();
    }
    if (params.sessionId && params.clauseId) {
      const session = await this.prisma.session.findFirst({
        where: { id: params.sessionId, partnershipId: params.partnershipId },
        select: { status: true },
      });
      if (session?.status === SessionStatus.completed) {
        throw sessionCompletedError();
      }
    }
    return true;
  }
}
