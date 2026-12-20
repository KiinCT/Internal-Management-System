import { Body, Controller, Get, HttpCode, Module, Patch, Post, Put, Query, Req } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { AuthUser, CurrentUser, Roles } from '../../common/decorators';
import { Role } from '../../common/enums';
import { NotificationsModule } from '../notifications/notifications.module';
import { UsersModule } from '../users/users.module';
import { WorkflowsModule } from '../workflows/workflows.module';
import {
  AdjustAttendanceDto,
  Attendance,
  AttendanceSchema,
  AttendanceSettings,
  AttendanceSettingsSchema,
  MonthQueryDto,
  UpdateAttendanceSettingsDto,
} from './attendance.schema';
import { AttendanceService } from './attendance.service';

@ApiTags('Attendance')
@ApiBearerAuth()
@Controller('attendance')
export class AttendanceController {
  constructor(private readonly service: AttendanceService) {}

  /** Trạng thái chấm công hôm nay + IP hiện tại có hợp lệ không. */
  @Get('today')
  today(@CurrentUser() u: AuthUser, @Req() req: Request) {
    return this.service.today(u, req.ip ?? '');
  }

  @Post('check-in')
  @HttpCode(200)
  checkIn(@CurrentUser() u: AuthUser, @Req() req: Request) {
    return this.service.checkIn(u, req.ip ?? '');
  }

  @Post('check-out')
  @HttpCode(200)
  checkOut(@CurrentUser() u: AuthUser, @Req() req: Request) {
    return this.service.checkOut(u, req.ip ?? '');
  }

  /** Công tháng của tôi (hoặc của userId nếu có quyền). */
  @Get('month')
  month(@CurrentUser() u: AuthUser, @Query() q: MonthQueryDto) {
    return this.service.monthOf(u, q);
  }

  @Get('timesheet')
  @Roles(Role.ADMIN, Role.DIRECTOR, Role.MANAGER)
  timesheet(@CurrentUser() u: AuthUser, @Query() q: MonthQueryDto) {
    return this.service.timesheet(u, q);
  }

  @Get('timesheet/export')
  @Roles(Role.ADMIN, Role.DIRECTOR, Role.MANAGER)
  exportTimesheet(@CurrentUser() u: AuthUser, @Query() q: MonthQueryDto) {
    return this.service.exportTimesheet(u, q);
  }

  @Put('records')
  @Roles(Role.ADMIN)
  adjust(@CurrentUser() u: AuthUser, @Body() dto: AdjustAttendanceDto) {
    return this.service.adjust(u, dto);
  }

  @Get('settings')
  @Roles(Role.ADMIN)
  settings() {
    return this.service.getSettings();
  }

  @Patch('settings')
  @Roles(Role.ADMIN)
  updateSettings(@Body() dto: UpdateAttendanceSettingsDto) {
    return this.service.updateSettings(dto);
  }

  /** Chạy nhắc chấm công ngay (dùng khi thử nghiệm). */
  @Post('reminders/run')
  @Roles(Role.ADMIN)
  @HttpCode(200)
  runReminders() {
    return this.service.runReminders();
  }
}

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Attendance.name, schema: AttendanceSchema },
      { name: AttendanceSettings.name, schema: AttendanceSettingsSchema },
    ]),
    UsersModule,
    WorkflowsModule,
    NotificationsModule,
  ],
  controllers: [AttendanceController],
  providers: [AttendanceService],
})
export class AttendanceModule {}
