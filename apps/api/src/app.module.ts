import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { AccountsModule } from './accounts/accounts.module';
import { AgreementModule } from './agreement/agreement.module';
import { AuthModule } from './auth/auth.module';
import { validateEnv } from './config/env';
import { HealthModule } from './health/health.module';
import { PartnersModule } from './partners/partners.module';
import { PartnershipsModule } from './partnerships/partnerships.module';
import { PrismaModule } from './prisma/prisma.module';
import { QuestionnaireModule } from './questionnaire/questionnaire.module';
import { ScenarioModule } from './scenario/scenario.module';
import { TestImportModule } from './test-import/test-import.module';
import { SessionsModule } from './sessions/sessions.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    PrismaModule,
    AuthModule,
    AccountsModule,
    PartnershipsModule,
    PartnersModule,
    SessionsModule,
    QuestionnaireModule,
    ScenarioModule,
    TestImportModule,
    AgreementModule,
    HealthModule,
  ],
})
export class AppModule {}
