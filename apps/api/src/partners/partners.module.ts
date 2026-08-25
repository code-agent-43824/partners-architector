import { Module } from '@nestjs/common';

import { QuestionnaireModule } from '../questionnaire/questionnaire.module';
import { PartnersController } from './partners.controller';
import { PartnersService } from './partners.service';

@Module({
  imports: [QuestionnaireModule],
  controllers: [PartnersController],
  providers: [PartnersService],
})
export class PartnersModule {}
