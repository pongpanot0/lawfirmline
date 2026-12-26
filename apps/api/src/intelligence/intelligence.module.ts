import { AiCreditsController } from './ai-credits.controller';
import { forwardRef, Module } from '@nestjs/common';
import { DocumentIntelligenceService } from './document-intelligence.service';
import { DateSuggestionsService } from './date-suggestions.service';
import { HearingNoticeExtractionService } from './hearing-notice-extraction.service';
import { ReceiptExtractionService } from './receipt-extraction.service';
import { IntelligenceController } from './intelligence.controller';
import { DateSuggestionsController } from './date-suggestions.controller';
import { CalendarModule } from '../calendar/calendar.module';
import { DocumentsModule } from '../documents/documents.module';

@Module({
  imports: [forwardRef(() => CalendarModule), forwardRef(() => DocumentsModule)],
  providers: [DocumentIntelligenceService, DateSuggestionsService, ReceiptExtractionService, HearingNoticeExtractionService],
  controllers: [AiCreditsController, IntelligenceController, DateSuggestionsController],
  exports: [DocumentIntelligenceService, DateSuggestionsService, ReceiptExtractionService, HearingNoticeExtractionService],
})
export class IntelligenceModule {}
