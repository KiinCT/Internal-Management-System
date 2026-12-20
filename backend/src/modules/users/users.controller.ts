import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Roles } from '../../common/decorators';
import { Role } from '../../common/enums';
import { ParseObjectIdPipe } from '../../common/pipes/parse-object-id.pipe';
import { CreateUserDto, QueryUserDto, UpdateUserDto } from './dto/user.dto';
import { MailService } from '../mail/mail.module';
import { UsersService } from './users.service';

@ApiTags('Users')
@ApiBearerAuth()
@Controller('users')
export class UsersController {
  constructor(
    private readonly usersService: UsersService,
    private readonly mail: MailService,
  ) {}

  @Get('lookup')
  lookup() {
    return this.usersService.findLookup();
  }

  @Get()
  @Roles(Role.ADMIN, Role.DIRECTOR, Role.MANAGER)
  findAll(@Query() query: QueryUserDto) {
    return this.usersService.findAll(query);
  }

  @Get(':id')
  findOne(@Param('id', ParseObjectIdPipe) id: string) {
    return this.usersService.findById(id);
  }

  @Post()
  @Roles(Role.ADMIN)
  create(@Body() dto: CreateUserDto) {
    return this.usersService.create(dto);
  }

  @Patch(':id')
  @Roles(Role.ADMIN)
  update(@Param('id', ParseObjectIdPipe) id: string, @Body() dto: UpdateUserDto) {
    return this.usersService.update(id, dto);
  }

  /** Cấp mật khẩu tạm (trả về 1 lần duy nhất) và gửi email cho người dùng. */
  @Post(':id/reset-password')
  @Roles(Role.ADMIN)
  @HttpCode(200)
  async resetPassword(@Param('id', ParseObjectIdPipe) id: string) {
    const { user, temporaryPassword } = await this.usersService.adminResetPassword(id);
    const emailed = await this.mail.send({
      to: user.email,
      subject: 'Mật khẩu tạm thời cho tài khoản WMS',
      text:
        `Xin chào ${user.fullName},\n\n` +
        `Quản trị viên đã đặt lại mật khẩu cho tài khoản của bạn.\n` +
        `Mật khẩu tạm: ${temporaryPassword}\n\n` +
        `Vui lòng đăng nhập và đổi mật khẩu ngay.`,
    });
    return { temporaryPassword, emailed };
  }

  @Delete(':id')
  @Roles(Role.ADMIN)
  remove(@Param('id', ParseObjectIdPipe) id: string) {
    return this.usersService.deactivate(id);
  }
}
