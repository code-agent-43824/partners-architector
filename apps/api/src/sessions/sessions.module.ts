import { Module } from '@nestjs/common';

import { AgreementModule } from '../agreement/agreement.module';
import { SessionsController } from './sessions.controller';
import { SessionsService } from './sessions.service';

@Module({
  imports: [AgreementModule],
  controllers: [SessionsController],
  providers: [SessionsService],
})
export class SessionsModule {}
