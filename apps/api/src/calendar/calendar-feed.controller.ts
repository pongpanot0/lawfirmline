import { Body, Controller, Delete, Get, HttpCode, Param, Post, Res, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuthUser, CALENDAR_FEED_SCOPES, CalendarFeedScope } from '@lawfirm/shared';
import { IsIn } from 'class-validator';
import type { Response } from 'express';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CalendarFeedService } from './calendar-feed.service';

export class RotateCalendarFeedDto {
  @IsIn(CALENDAR_FEED_SCOPES)
  scope!: CalendarFeedScope;
}

@Controller('calendar/feed')
@UseGuards(JwtAuthGuard)
export class CalendarFeedController {
  constructor(private readonly feeds: CalendarFeedService) {}

  @Get()
  status(@CurrentUser() user: AuthUser) {
    return this.feeds.status(user);
  }

  @Post()
  rotate(@CurrentUser() user: AuthUser, @Body() dto: RotateCalendarFeedDto) {
    return this.feeds.rotate(user, dto.scope);
  }

  @Delete()
  @HttpCode(204)
  revoke(@CurrentUser() user: AuthUser) {
    return this.feeds.revoke(user);
  }
}

/** Fetched by Google and Apple servers: the secret address is the only credential. */
@Controller('calendar-feed')
export class PublicCalendarFeedController {
  constructor(private readonly feeds: CalendarFeedService) {}

  @Get(':file')
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  async render(@Param('file') file: string, @Res({ passthrough: true }) res: Response) {
    const ics = await this.feeds.render(file);
    // Set after rendering, so a refusal stays an ordinary uncached JSON 404.
    res.set({ 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'private, max-age=300', 'X-Robots-Tag': 'noindex' });
    return ics;
  }
}
