import { randomUUID } from 'node:crypto';

import {
  ConflictException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { type Account, AccountStatus, Role } from '@prisma/client';

import { PrismaService } from '../prisma/prisma.service';
import type { AuthUser, JwtPayload } from './auth.types';
import type { ChangePasswordDto, RegisterDto, UpdatePreferencesDto } from './dto';
import { PasswordService } from './password.service';

function toAuthUser(account: Account): AuthUser {
  return {
    id: account.id,
    email: account.email,
    role: account.role,
    displayName: account.displayName,
    guidedMode: account.guidedMode,
  };
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  /** Self-service registration creates an architect account (spec FR-1.1). */
  async register(dto: RegisterDto): Promise<AuthUser> {
    const registrationCode = this.config.get<string>('AUTH_REGISTRATION_CODE');
    if (registrationCode && dto.registrationCode !== registrationCode) {
      throw new ForbiddenException('Registration code is invalid');
    }

    const email = dto.email.toLowerCase();
    const existing = await this.prisma.account.findUnique({ where: { email } });
    if (existing) {
      throw new ConflictException('Email already registered');
    }
    const account = await this.prisma.account.create({
      data: {
        email,
        passwordHash: await this.passwords.hash(dto.password),
        role: Role.architect,
        displayName: dto.displayName ?? null,
      },
    });
    return toAuthUser(account);
  }

  /** Verifies credentials, returning the user or throwing 401. */
  async validateCredentials(email: string, password: string): Promise<AuthUser> {
    const account = await this.prisma.account.findUnique({ where: { email: email.toLowerCase() } });
    if (!account) {
      // Equalize timing to avoid trivial user enumeration.
      await this.passwords.hash('timing-equalization-decoy');
      throw new UnauthorizedException('Invalid credentials');
    }
    const valid = await this.passwords.verify(account.passwordHash, password);
    if (!valid) {
      throw new UnauthorizedException('Invalid credentials');
    }
    if (account.status !== AccountStatus.active) {
      throw new UnauthorizedException('Account is blocked');
    }
    return toAuthUser(account);
  }

  /** Signs the session JWT for an authenticated user. */
  async issueToken(user: AuthUser): Promise<string> {
    const { sessionVersion } = await this.prisma.account.findUniqueOrThrow({
      where: { id: user.id },
      select: { sessionVersion: true },
    });
    return this.jwt.sign(
      { sub: user.id, role: user.role, ver: sessionVersion },
      { jwtid: randomUUID() },
    );
  }

  /** Ends one session: its token stops working although it has not expired. */
  async endSession(token: string): Promise<void> {
    const { jti, exp } = this.jwt.decode<JwtPayload>(token);
    // An expired token is refused anyway, so its record is no longer needed.
    await this.prisma.revokedSession.deleteMany({ where: { expiresAt: { lt: new Date() } } });
    if (jti && exp) {
      await this.prisma.revokedSession.createMany({
        data: { id: jti, expiresAt: new Date(exp * 1000) },
        skipDuplicates: true,
      });
    }
  }

  /**
   * Changes the current user's password after verifying the old password. This
   * ends all of the user's sessions; the caller issues a new one for this device.
   */
  async changePassword(user: AuthUser, dto: ChangePasswordDto): Promise<void> {
    const account = await this.prisma.account.findUnique({ where: { id: user.id } });
    if (!account) {
      throw new UnauthorizedException('Account unavailable');
    }
    const valid = await this.passwords.verify(account.passwordHash, dto.currentPassword);
    if (!valid) {
      throw new UnauthorizedException('Invalid current password');
    }
    await this.prisma.account.update({
      where: { id: user.id },
      data: {
        passwordHash: await this.passwords.hash(dto.newPassword),
        sessionVersion: { increment: 1 },
      },
    });
  }

  /** Updates the user's own preferences (D7), returning the fresh principal. */
  async updatePreferences(user: AuthUser, dto: UpdatePreferencesDto): Promise<AuthUser> {
    const account = await this.prisma.account.update({
      where: { id: user.id },
      data: { guidedMode: dto.guidedMode },
    });
    return toAuthUser(account);
  }
}
