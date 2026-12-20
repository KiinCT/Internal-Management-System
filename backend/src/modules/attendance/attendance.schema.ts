import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsMongoId,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { HydratedDocument, SchemaTypes, Types } from 'mongoose';

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/* ---------- Bản ghi chấm công: mỗi người một bản ghi mỗi ngày ---------- */
export type AttendanceDocument = HydratedDocument<Attendance>;

@Schema({ collection: 'attendances', timestamps: true, toJSON: { versionKey: false } })
export class Attendance {
  @Prop({ type: SchemaTypes.ObjectId, ref: 'User', required: true }) userId: Types.ObjectId;
  /** Ngày làm việc theo giờ Việt Nam, dạng 'YYYY-MM-DD'. */
  @Prop({ required: true }) date: string;
  @Prop({ type: Date, default: null }) checkInAt?: Date | null;
  @Prop() checkInIp?: string;
  @Prop({ type: Date, default: null }) checkOutAt?: Date | null;
  @Prop() checkOutIp?: string;
  /** Đã được quản trị viên chỉnh sửa. */
  @Prop({ default: false }) adjusted: boolean;
  @Prop({ type: SchemaTypes.ObjectId, ref: 'User', default: null }) adjustedBy?: Types.ObjectId | null;
  @Prop() adjustNote?: string;
}
export const AttendanceSchema = SchemaFactory.createForClass(Attendance);
AttendanceSchema.index({ userId: 1, date: 1 }, { unique: true });
AttendanceSchema.index({ date: 1 });

/* ---------- Cấu hình chấm công (một bản ghi duy nhất) ---------- */
@Schema({ _id: false })
export class AllowedIp {
  @Prop({ required: true }) value: string;
  @Prop() label?: string;
}
const AllowedIpSchema = SchemaFactory.createForClass(AllowedIp);

@Schema({ _id: false })
export class Holiday {
  @Prop({ required: true }) date: string;
  @Prop({ required: true }) name: string;
}
const HolidaySchema = SchemaFactory.createForClass(Holiday);

@Schema({ collection: 'attendance_settings', timestamps: true, toJSON: { versionKey: false } })
export class AttendanceSettings {
  @Prop({ required: true, unique: true, default: 'default' }) key: string;
  /** Bật thì chỉ chấm công được khi dùng mạng văn phòng (IP nằm trong allowedIps). */
  @Prop({ default: false }) enforceIp: boolean;
  @Prop({ type: [AllowedIpSchema], default: [] }) allowedIps: AllowedIp[];
  @Prop({ default: '08:00' }) workStart: string;
  @Prop({ default: '17:00' }) workEnd: string;
  @Prop({ default: '12:00' }) breakStart: string;
  @Prop({ default: '13:00' }) breakEnd: string;
  @Prop({ default: 5 }) graceMinutes: number;
  @Prop({ type: [Number], default: [1, 2, 3, 4, 5] }) workDays: number[];
  @Prop({ type: [HolidaySchema], default: [] }) holidays: Holiday[];
  /** Được chấm công ngoài mạng văn phòng (làm từ xa, đi thị trường). */
  @Prop({ type: [{ type: SchemaTypes.ObjectId, ref: 'User' }], default: [] }) remoteUserIds: Types.ObjectId[];
  /** Không thuộc diện chấm công (không hiện trên bảng công, không bị nhắc). */
  @Prop({ type: [{ type: SchemaTypes.ObjectId, ref: 'User' }], default: [] }) exemptUserIds: Types.ObjectId[];
  @Prop({ default: true }) remindCheckIn: boolean;
  @Prop({ default: true }) remindCheckOut: boolean;
  /** Ngày đã gửi nhắc (chống gửi trùng khi chạy nhiều instance). */
  @Prop({ type: String, default: null }) checkInRemindedOn?: string | null;
  @Prop({ type: String, default: null }) checkOutRemindedOn?: string | null;
}
export const AttendanceSettingsSchema = SchemaFactory.createForClass(AttendanceSettings);

/* ---------- DTO ---------- */
export class AllowedIpDto {
  @ApiProperty({ example: '113.161.10.0/24' }) @IsString() @MaxLength(64) value: string;
  @ApiPropertyOptional({ example: 'Văn phòng Hà Nội' }) @IsOptional() @IsString() @MaxLength(100) label?: string;
}

export class HolidayDto {
  @ApiProperty({ example: '2027-01-01' }) @Matches(DATE, { message: 'Ngày lễ phải có dạng YYYY-MM-DD' }) date: string;
  @ApiProperty({ example: 'Tết Dương lịch' }) @IsString() @MaxLength(100) name: string;
}

export class UpdateAttendanceSettingsDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() enforceIp?: boolean;

  @ApiPropertyOptional({ type: [AllowedIpDto] })
  @IsOptional() @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => AllowedIpDto)
  allowedIps?: AllowedIpDto[];

  @ApiPropertyOptional({ example: '08:00' }) @IsOptional() @Matches(HHMM, { message: 'Giờ phải có dạng HH:mm' }) workStart?: string;
  @ApiPropertyOptional({ example: '17:00' }) @IsOptional() @Matches(HHMM, { message: 'Giờ phải có dạng HH:mm' }) workEnd?: string;
  @ApiPropertyOptional({ example: '12:00' }) @IsOptional() @Matches(HHMM, { message: 'Giờ phải có dạng HH:mm' }) breakStart?: string;
  @ApiPropertyOptional({ example: '13:00' }) @IsOptional() @Matches(HHMM, { message: 'Giờ phải có dạng HH:mm' }) breakEnd?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(120) graceMinutes?: number;

  @ApiPropertyOptional({ type: [Number], description: '0 = Chủ nhật ... 6 = Thứ bảy' })
  @IsOptional() @IsArray() @ArrayMaxSize(7) @IsInt({ each: true }) @Min(0, { each: true }) @Max(6, { each: true })
  workDays?: number[];

  @ApiPropertyOptional({ type: [HolidayDto] })
  @IsOptional() @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => HolidayDto)
  holidays?: HolidayDto[];

  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsMongoId({ each: true }) remoteUserIds?: string[];
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @IsMongoId({ each: true }) exemptUserIds?: string[];
  @ApiPropertyOptional() @IsOptional() @IsBoolean() remindCheckIn?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() remindCheckOut?: boolean;
}

export class MonthQueryDto {
  @ApiProperty({ example: '2026-12' }) @Matches(MONTH, { message: 'Tháng phải có dạng YYYY-MM' }) month: string;
  @ApiPropertyOptional() @IsOptional() @IsMongoId() departmentId?: string;
  @ApiPropertyOptional() @IsOptional() @IsMongoId() userId?: string;
}

/** Quản trị viên sửa công. Để trống cả giờ vào và giờ ra thì xóa bản ghi ngày đó. */
export class AdjustAttendanceDto {
  @ApiProperty() @IsMongoId() userId: string;
  @ApiProperty({ example: '2026-12-18' }) @Matches(DATE, { message: 'Ngày phải có dạng YYYY-MM-DD' }) date: string;
  @ApiPropertyOptional({ example: '08:00' }) @IsOptional() @Matches(HHMM, { message: 'Giờ vào phải có dạng HH:mm' }) checkIn?: string;
  @ApiPropertyOptional({ example: '17:00' }) @IsOptional() @Matches(HHMM, { message: 'Giờ ra phải có dạng HH:mm' }) checkOut?: string;
  @ApiProperty({ description: 'Lý do chỉnh sửa' }) @IsString() @MaxLength(500) note: string;
}
