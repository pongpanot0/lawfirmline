import { EventResponsibilityController } from './event-responsibility.controller';
import { EventResponsibilityService } from './event-responsibility.service';
import { forwardRef, Module } from '@nestjs/common';
import { CalendarFeedController, PublicCalendarFeedController } from './calendar-feed.controller';
import { CalendarFeedService } from './calendar-feed.service';
import { CourtOutcomePromptScheduler } from './court-outcome-prompt.scheduler';
import { CourtDayService } from './court-day.service';
import { CourtDayController } from './court-day.controller';
import { CalendarService } from './calendar.service';
import { OutlookCalendarItemsController } from './outlook-calendar-items.controller';
import { OutlookCalendarItemsService } from './outlook-calendar-items.service';
import { CalendarController } from './calendar.controller';
import { OutlookChangesController } from './outlook-changes.controller';
import { OutlookChangesService } from './outlook-changes.service';
import { AvailabilityController } from './availability.controller';
import { AvailabilityService } from './availability.service';
import { TravelModule } from '../travel/travel.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { DeadlinesModule } from '../deadlines/deadlines.module';
import { OutlookIntegrationModule } from '../outlook-integration/outlook-integration.module';
import { SaasModule } from '../saas/saas.module';

@Module({
  imports: [forwardRef(() => SaasModule), TravelModule, forwardRef(() => NotificationsModule), forwardRef(() => DeadlinesModule), forwardRef(() => OutlookIntegrationModule)],
  controllers: [CalendarFeedController, PublicCalendarFeedController, OutlookCalendarItemsController, CalendarController, AvailabilityController, OutlookChangesController, CourtDayController, EventResponsibilityController],
  providers: [CalendarFeedService, CourtOutcomePromptScheduler, OutlookCalendarItemsService, CalendarService, AvailabilityService, OutlookChangesService, CourtDayService, EventResponsibilityService],
  exports: [CalendarService, CourtDayService, EventResponsibilityService],
})
export class CalendarModule {}
