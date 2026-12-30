import { CoachingModule } from './coaching/coaching.module';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { PracticeSetupModule } from './practice-setup/practice-setup.module';
import { LawyerLicenseModule } from './lawyer-license/lawyer-license.module';
import { PaperFilesModule } from './paper-files/paper-files.module';
import { AnnouncementsModule } from './announcements/announcements.module';
import { AppFeedbackModule } from './app-feedback/app-feedback.module';
import { ErrorLogModule } from './error-log/error-log.module';
import { Module, NestModule, MiddlewareConsumer } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { join } from 'path';
import { ScheduleModule } from '@nestjs/schedule';
import { PrismaModule } from './prisma/prisma.module';
import { CommonModule } from './common/common.module';
import { AuthModule } from './auth/auth.module';
import { SaasModule } from './saas/saas.module';
import { TenantResolveMiddleware } from './saas/middleware/tenant-resolve.middleware';
import { UsersModule } from './users/users.module';
import { CasesModule } from './cases/cases.module';
import { TasksModule } from './tasks/tasks.module';
import { DocumentsModule } from './documents/documents.module';
import { CalendarModule } from './calendar/calendar.module';
import { BillingModule } from './billing/billing.module';
import { NotificationsModule } from './notifications/notifications.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { ReportsModule } from './reports/reports.module';
import { AuditLogModule } from './audit-log/audit-log.module';
import { CaseTypesModule } from './case-types/case-types.module';
import { CustomFieldsModule } from './custom-fields/custom-fields.module';
import { InsuranceClaimsModule } from './insurance-claims/insurance-claims.module';
import { ClientsModule } from './clients/clients.module';
import { ClientPortalModule } from './client-portal/client-portal.module';
import { CourtsModule } from './courts/courts.module';
import { TravelModule } from './travel/travel.module';
import { IntelligenceModule } from './intelligence/intelligence.module';
import { AiTrayModule } from './ai-tray/ai-tray.module';
import { SecretaryModule } from './secretary/secretary.module';
import { RagModule } from './rag/rag.module';
import { LegalModule } from './legal/legal.module';
import { TemplatesModule } from './templates/templates.module';
import { EmailTemplatesModule } from './email-templates/email-templates.module';
import { HealthModule } from './health/health.module';
import { OperationsModule } from './operations/operations.module';
import { SopsModule } from './sops/sops.module';
import { ClosingEmailModule } from './closing-email/closing-email.module';
import { AgendaModule } from './agenda/agenda.module';
import { DeadlinesModule } from './deadlines/deadlines.module';
import { HolidaysModule } from './holidays/holidays.module';
import { EmailIntakeModule } from './email-intake/email-intake.module';
import { ConflictCheckModule } from './conflict-check/conflict-check.module';
import { DocumentReviewModule } from './document-review/document-review.module';
import { OutlookIntegrationModule } from './outlook-integration/outlook-integration.module';
import { CaseDriveModule } from './outlook-integration/drive/case-drive.module';
import { CaseImportModule } from './case-import/case-import.module';
import { DataImportModule } from './data-import/data-import.module';
import { CargoClaimsModule } from './cargo-claims/cargo-claims.module';
import { WorkflowsModule } from './workflows/workflows.module';
import { McpModule } from './mcp/mcp.module';

@Module({
  imports: [
    // Default ceiling per client IP; auth endpoints set much tighter limits (see AUTH_THROTTLE).
    ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: 600 }]),
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: join(__dirname, '..', '.env'),
    }),
    ScheduleModule.forRoot(),
    PrismaModule,
    ErrorLogModule,
    AppFeedbackModule,
    AnnouncementsModule,
    CommonModule,
    HealthModule,
    AuthModule,
    SaasModule,
    UsersModule,
    CasesModule,
    TasksModule,
    DocumentsModule,
    CalendarModule,
    BillingModule,
    NotificationsModule,
    DashboardModule,
    ReportsModule,
    AuditLogModule,
    CaseTypesModule,
    CustomFieldsModule,
    InsuranceClaimsModule,
    ClientsModule,
    ClientPortalModule,
    CourtsModule,
    TravelModule,
    IntelligenceModule,
    AiTrayModule,
    SecretaryModule,
    RagModule,
    LegalModule,
    TemplatesModule,
    EmailTemplatesModule,
    OperationsModule,
    SopsModule,
    PracticeSetupModule,
    LawyerLicenseModule,
    PaperFilesModule,
    ClosingEmailModule,
    AgendaModule,
    DeadlinesModule,
    HolidaysModule,
    EmailIntakeModule,
    DocumentReviewModule,
    OutlookIntegrationModule,
    CaseDriveModule,
    CaseImportModule,
    DataImportModule,
    ConflictCheckModule,
    CargoClaimsModule,
    WorkflowsModule,
    McpModule,
    CoachingModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(TenantResolveMiddleware).forRoutes('*');
  }
}
