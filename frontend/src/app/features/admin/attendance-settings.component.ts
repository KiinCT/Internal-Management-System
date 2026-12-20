import { Component, inject, OnInit, signal } from '@angular/core';
import { ApiService } from '../../core/api.service';
import { LookupService } from '../../core/data.service';
import { UserRef } from '../../core/models';
import { NotifyService } from '../../core/notify.service';
import { SHARED_IMPORTS } from '../../shared/material';
import { AttendanceSettings, TodayInfo } from '../attendance/attendance.models';

const DAYS = [
  { value: 1, label: 'Thứ 2' },
  { value: 2, label: 'Thứ 3' },
  { value: 3, label: 'Thứ 4' },
  { value: 4, label: 'Thứ 5' },
  { value: 5, label: 'Thứ 6' },
  { value: 6, label: 'Thứ 7' },
  { value: 0, label: 'Chủ nhật' },
];

@Component({
  standalone: true,
  imports: [...SHARED_IMPORTS],
  template: `
    <div class="page narrow" *ngIf="s() as s; else loadingTpl">
      <div class="page-header">
        <h1>Cấu hình chấm công</h1>
        <button mat-flat-button color="primary" (click)="save()" [disabled]="saving()">
          <mat-icon>save</mat-icon> Lưu cấu hình
        </button>
      </div>

      <mat-card class="mb-16">
        <mat-card-header><mat-card-title>Mạng văn phòng</mat-card-title></mat-card-header>
        <mat-card-content>
          <mat-slide-toggle [(ngModel)]="s.enforceIp" class="mt-16">
            Chỉ cho chấm công khi dùng mạng văn phòng
          </mat-slide-toggle>
          <p class="muted">
            Hệ thống so IP công cộng của người chấm với danh sách bên dưới. Có thể nhập một địa chỉ (113.161.10.5) hoặc
            một dải (113.161.10.0/24). Văn phòng có nhiều đường mạng thì khai báo đủ các IP.
          </p>
          <div class="current-ip" *ngIf="currentIp()">
            IP của bạn lúc này: <strong>{{ currentIp() }}</strong>
            <button mat-stroked-button (click)="addCurrentIp()" [disabled]="hasIp(currentIp())">
              <mat-icon>add</mat-icon> Thêm IP này
            </button>
          </div>
          <div class="row" *ngFor="let ip of s.allowedIps; let i = index">
            <mat-form-field appearance="outline" class="flex-1">
              <mat-label>IP / dải IP</mat-label>
              <input matInput [(ngModel)]="ip.value" placeholder="113.161.10.0/24" />
            </mat-form-field>
            <mat-form-field appearance="outline" class="flex-1">
              <mat-label>Ghi chú</mat-label>
              <input matInput [(ngModel)]="ip.label" placeholder="Văn phòng Hà Nội - FPT" />
            </mat-form-field>
            <button mat-icon-button (click)="s.allowedIps.splice(i, 1)" matTooltip="Xóa"><mat-icon>delete</mat-icon></button>
          </div>
          <button mat-button (click)="s.allowedIps.push({ value: '', label: '' })"><mat-icon>add</mat-icon> Thêm IP</button>
          <p class="muted warn-text" *ngIf="currentIp() && isPrivate(currentIp())">
            IP đang thấy là IP nội bộ ({{ currentIp() }}). Nếu máy chủ chạy sau nginx / proxy, hãy đặt biến TRUST_PROXY
            để hệ thống đọc đúng IP thật của người dùng.
          </p>
        </mat-card-content>
      </mat-card>

      <mat-card class="mb-16">
        <mat-card-header><mat-card-title>Giờ làm việc</mat-card-title></mat-card-header>
        <mat-card-content>
          <div class="grid4 mt-16">
            <mat-form-field appearance="outline"><mat-label>Giờ vào</mat-label><input matInput type="time" [(ngModel)]="s.workStart" /></mat-form-field>
            <mat-form-field appearance="outline"><mat-label>Bắt đầu nghỉ trưa</mat-label><input matInput type="time" [(ngModel)]="s.breakStart" /></mat-form-field>
            <mat-form-field appearance="outline"><mat-label>Hết nghỉ trưa</mat-label><input matInput type="time" [(ngModel)]="s.breakEnd" /></mat-form-field>
            <mat-form-field appearance="outline"><mat-label>Giờ ra</mat-label><input matInput type="time" [(ngModel)]="s.workEnd" /></mat-form-field>
          </div>
          <mat-form-field appearance="outline">
            <mat-label>Số phút du di</mat-label>
            <input matInput type="number" min="0" max="120" [(ngModel)]="s.graceMinutes" />
          </mat-form-field>
          <p class="muted">
            Đi muộn / về sớm trong số phút du di không bị tính. Mỗi buổi (sáng / chiều) có mặt từ một nửa thời lượng trở lên được tính 0,5 công.
          </p>
          <div class="days">
            <span class="muted">Ngày làm việc:</span>
            <mat-checkbox *ngFor="let d of days" [checked]="s.workDays.includes(d.value)" (change)="toggleDay(d.value, $event.checked)">
              {{ d.label }}
            </mat-checkbox>
          </div>
        </mat-card-content>
      </mat-card>

      <mat-card class="mb-16">
        <mat-card-header><mat-card-title>Ngày lễ</mat-card-title></mat-card-header>
        <mat-card-content>
          <div class="row mt-16" *ngFor="let h of s.holidays; let i = index">
            <mat-form-field appearance="outline"><mat-label>Ngày</mat-label><input matInput type="date" [(ngModel)]="h.date" /></mat-form-field>
            <mat-form-field appearance="outline" class="flex-1"><mat-label>Tên ngày lễ</mat-label><input matInput [(ngModel)]="h.name" /></mat-form-field>
            <button mat-icon-button (click)="s.holidays.splice(i, 1)" matTooltip="Xóa"><mat-icon>delete</mat-icon></button>
          </div>
          <button mat-button (click)="s.holidays.push({ date: '', name: '' })"><mat-icon>add</mat-icon> Thêm ngày lễ</button>
        </mat-card-content>
      </mat-card>

      <mat-card class="mb-16">
        <mat-card-header><mat-card-title>Nhân sự</mat-card-title></mat-card-header>
        <mat-card-content>
          <mat-form-field appearance="outline" class="w-100 mt-16">
            <mat-label>Được chấm công ngoài văn phòng (làm từ xa, đi công tác...)</mat-label>
            <mat-select multiple [(ngModel)]="s.remoteUserIds">
              <mat-option *ngFor="let u of users()" [value]="u._id">{{ u.fullName }} — {{ u.email }}</mat-option>
            </mat-select>
          </mat-form-field>
          <mat-form-field appearance="outline" class="w-100">
            <mat-label>Không thuộc diện chấm công</mat-label>
            <mat-select multiple [(ngModel)]="s.exemptUserIds">
              <mat-option *ngFor="let u of users()" [value]="u._id">{{ u.fullName }} — {{ u.email }}</mat-option>
            </mat-select>
            <mat-hint>Không hiện trên bảng công và không nhận nhắc chấm công</mat-hint>
          </mat-form-field>
        </mat-card-content>
      </mat-card>

      <mat-card class="mb-16">
        <mat-card-header><mat-card-title>Nhắc nhở</mat-card-title></mat-card-header>
        <mat-card-content class="toggles">
          <mat-slide-toggle [(ngModel)]="s.remindCheckIn">Nhắc người chưa vào ca (sau giờ vào 15 phút)</mat-slide-toggle>
          <mat-slide-toggle [(ngModel)]="s.remindCheckOut">Nhắc người chưa ra ca (sau giờ ra 30 phút)</mat-slide-toggle>
        </mat-card-content>
      </mat-card>
    </div>
    <ng-template #loadingTpl><mat-progress-bar mode="indeterminate"></mat-progress-bar></ng-template>
  `,
  styles: [
    `
      .narrow { max-width: 900px; }
      .row { display: flex; gap: 12px; align-items: center; }
      .grid4 { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; }
      @media (max-width: 700px) { .grid4 { grid-template-columns: 1fr 1fr; } }
      .days { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin-top: 12px; }
      .current-ip { display: flex; gap: 12px; align-items: center; margin: 8px 0 16px; }
      .warn-text { color: #b45309; }
      .toggles { display: flex; flex-direction: column; gap: 12px; padding-top: 16px; }
    `,
  ],
})
export class AttendanceSettingsComponent implements OnInit {
  private api = inject(ApiService);
  private notify = inject(NotifyService);
  private lookup = inject(LookupService);

  readonly days = DAYS;
  s = signal<AttendanceSettings | null>(null);
  users = signal<UserRef[]>([]);
  currentIp = signal('');
  saving = signal(false);

  ngOnInit() {
    this.load();
    this.lookup.users().subscribe((u) => this.users.set(u));
    this.api.get<TodayInfo>('/attendance/today').subscribe((t) => this.currentIp.set(t.ip));
  }

  load() {
    this.api.get<AttendanceSettings>('/attendance/settings').subscribe({
      next: (s) => this.s.set(this.clean(s)),
      error: (e) => this.notify.apiError(e),
    });
  }

  private clean(s: AttendanceSettings): AttendanceSettings {
    return {
      enforceIp: s.enforceIp,
      allowedIps: s.allowedIps.map((i) => ({ value: i.value, label: i.label ?? '' })),
      workStart: s.workStart,
      workEnd: s.workEnd,
      breakStart: s.breakStart,
      breakEnd: s.breakEnd,
      graceMinutes: s.graceMinutes,
      workDays: [...s.workDays],
      holidays: s.holidays.map((h) => ({ date: h.date, name: h.name })),
      remoteUserIds: s.remoteUserIds.map(String),
      exemptUserIds: s.exemptUserIds.map(String),
      remindCheckIn: s.remindCheckIn,
      remindCheckOut: s.remindCheckOut,
    };
  }

  hasIp(ip: string) {
    return !!this.s()?.allowedIps.some((i) => i.value.trim() === ip);
  }

  addCurrentIp() {
    this.s()?.allowedIps.push({ value: this.currentIp(), label: 'Văn phòng' });
  }

  isPrivate(ip: string) {
    return /^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1$|f[cd])/.test(ip);
  }

  toggleDay(day: number, on: boolean) {
    const s = this.s();
    if (!s) return;
    s.workDays = on ? [...s.workDays, day] : s.workDays.filter((d) => d !== day);
  }

  save() {
    const s = this.s();
    if (!s) return;
    const body = {
      ...s,
      graceMinutes: Number(s.graceMinutes) || 0,
      allowedIps: s.allowedIps.filter((i) => i.value.trim()).map((i) => ({ value: i.value.trim(), label: i.label?.trim() || undefined })),
      holidays: s.holidays.filter((h) => h.date && h.name.trim()),
    };
    this.saving.set(true);
    this.api.patch<AttendanceSettings>('/attendance/settings', body).subscribe({
      next: (r) => {
        this.saving.set(false);
        this.s.set(this.clean(r));
        this.notify.success('Đã lưu cấu hình chấm công');
      },
      error: (e) => {
        this.saving.set(false);
        this.notify.apiError(e);
      },
    });
  }
}
