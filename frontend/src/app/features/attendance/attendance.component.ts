import { Component, computed, inject, OnDestroy, OnInit, signal } from '@angular/core';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { NotifyService } from '../../core/notify.service';
import { SHARED_IMPORTS } from '../../shared/material';
import {
  currentVnMonth,
  DAY_STATUS_LABELS,
  describeCell,
  MonthSheet,
  TodayInfo,
  vnClock,
  WEEKDAYS_SHORT,
} from './attendance.models';

@Component({
  standalone: true,
  imports: [...SHARED_IMPORTS],
  template: `
    <div class="page">
      <div class="page-header">
        <h1>Chấm công</h1>
        <a mat-stroked-button routerLink="/attendance/timesheet" *ngIf="canViewTimesheet">
          <mat-icon>table_view</mat-icon> Bảng công
        </a>
      </div>

      <mat-card class="punch" *ngIf="info() as t; else loadingTpl">
        <div class="clock-col">
          <div class="clock">{{ clock() }}</div>
          <div class="muted">{{ dateLabel() }}</div>
          <div class="muted mt-8">
            Giờ làm {{ t.schedule.workStart }}–{{ t.schedule.workEnd }} · nghỉ trưa {{ t.schedule.breakStart }}–{{ t.schedule.breakEnd }}
          </div>
        </div>

        <div class="status-col">
          <div class="net" [ngClass]="netClass()">
            <mat-icon>{{ netIcon() }}</mat-icon>
            <div>
              <div class="net-title">{{ netTitle() }}</div>
              <div class="muted">IP hiện tại: {{ t.ip || 'không xác định' }}</div>
            </div>
          </div>

          <div class="times">
            <div>
              <div class="muted">Giờ vào</div>
              <div class="time">{{ time(t.record?.checkInAt) || '--:--' }}</div>
            </div>
            <div>
              <div class="muted">Giờ ra</div>
              <div class="time">{{ time(t.record?.checkOutAt) || '--:--' }}</div>
            </div>
            <div>
              <div class="muted">Trạng thái</div>
              <div class="time small">{{ statusLabel(t) }}</div>
            </div>
          </div>
          <div class="muted" *ngIf="t.result.lateMinutes">Đi muộn {{ t.result.lateMinutes }} phút</div>

          <div class="actions" *ngIf="!t.exempt">
            <button
              mat-flat-button
              color="primary"
              *ngIf="!t.record?.checkInAt"
              [disabled]="busy() || !t.ipAllowed"
              (click)="punch('check-in')"
            >
              <mat-icon>login</mat-icon> Vào ca
            </button>
            <button
              mat-flat-button
              color="accent"
              *ngIf="t.record?.checkInAt"
              [disabled]="busy() || !t.ipAllowed"
              (click)="punch('check-out')"
            >
              <mat-icon>logout</mat-icon> {{ t.record?.checkOutAt ? 'Cập nhật giờ ra' : 'Ra ca' }}
            </button>
            <button mat-button (click)="loadToday()" matTooltip="Kiểm tra lại mạng">
              <mat-icon>refresh</mat-icon> Kiểm tra lại
            </button>
          </div>
          <div class="hint" *ngIf="!t.exempt && !t.ipAllowed">
            Hãy kết nối Wi-Fi / mạng LAN của văn phòng (tắt VPN, tắt 4G) rồi bấm "Kiểm tra lại".
          </div>
        </div>
      </mat-card>
      <ng-template #loadingTpl><mat-progress-bar mode="indeterminate"></mat-progress-bar></ng-template>

      <div class="page-header mt-24">
        <h2>Công của tôi</h2>
        <div class="filters">
          <mat-form-field appearance="outline" class="month">
            <mat-label>Tháng</mat-label>
            <input matInput type="month" [(ngModel)]="month" (change)="loadMonth()" />
          </mat-form-field>
        </div>
      </div>

      <ng-container *ngIf="sheet() as s">
        <div class="tiles">
          <div class="tile">
            <div class="value">{{ s.totals.credit }}<span class="muted">/{{ s.standardDays }}</span></div>
            <div class="muted">Ngày công</div>
          </div>
          <div class="tile"><div class="value">{{ s.totals.leaveDays }}</div><div class="muted">Nghỉ phép</div></div>
          <div class="tile" [class.warn]="s.totals.absentDays">
            <div class="value">{{ s.totals.absentDays }}</div><div class="muted">Vắng không phép</div>
          </div>
          <div class="tile" [class.warn]="s.totals.lateCount">
            <div class="value">{{ s.totals.lateCount }}</div>
            <div class="muted">Lần đi muộn ({{ s.totals.lateMinutes }} phút)</div>
          </div>
          <div class="tile"><div class="value">{{ s.totals.earlyCount }}</div><div class="muted">Lần về sớm</div></div>
          <div class="tile" [class.warn]="s.totals.missingOut">
            <div class="value">{{ s.totals.missingOut }}</div><div class="muted">Quên chấm ra</div>
          </div>
          <div class="tile" *ngIf="s.totals.offDayCredit">
            <div class="value">{{ s.totals.offDayCredit }}</div><div class="muted">Công ngày nghỉ/lễ</div>
          </div>
        </div>

        <div class="table-wrap">
          <table class="days">
            <thead>
              <tr><th>Ngày</th><th>Vào</th><th>Ra</th><th>Công</th><th>Trạng thái</th><th>Ghi chú</th></tr>
            </thead>
            <tbody>
              <tr *ngFor="let d of s.days" [class.off]="!d.isWorkday">
                <td class="nowrap">{{ weekday(d.weekday) }}, {{ d.date.slice(8) }}/{{ d.date.slice(5, 7) }}</td>
                <td>{{ s.cells[d.date].checkIn || '' }}</td>
                <td>{{ s.cells[d.date].checkOut || '' }}</td>
                <td><span class="att-sym" [ngClass]="'s-' + s.cells[d.date].status">{{ s.cells[d.date].symbol }}</span></td>
                <td>{{ label(s.cells[d.date].status) }}<span *ngIf="d.holidayName"> ({{ d.holidayName }})</span></td>
                <td class="muted">{{ note(s.cells[d.date]) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p class="muted mt-8">
          Quên chấm công hoặc chấm sai? Hãy tạo đề xuất hoặc báo quản lý để quản trị viên điều chỉnh.
        </p>
      </ng-container>
    </div>
  `,
  styles: [
    `
      .punch { display: grid; grid-template-columns: 1fr 1.4fr; gap: 24px; padding: 24px; }
      @media (max-width: 800px) { .punch { grid-template-columns: 1fr; } }
      .clock { line-height: 1.15; margin-bottom: 4px; font-size: 56px; font-weight: 600; font-variant-numeric: tabular-nums; letter-spacing: 1px; }
      .mt-8 { margin-top: 8px; }
      .mt-24 { margin-top: 24px; }
      .net { display: flex; gap: 12px; align-items: center; padding: 12px; border-radius: 8px; margin-bottom: 16px; }
      .net.ok { background: #dcfce7; color: #166534; }
      .net.bad { background: #fee2e2; color: #991b1b; }
      .net.info { background: #e0f2fe; color: #075985; }
      .net-title { font-weight: 600; }
      .times { display: flex; gap: 32px; margin-bottom: 8px; }
      .time { font-size: 24px; font-weight: 600; font-variant-numeric: tabular-nums; }
      .time.small { font-size: 16px; padding-top: 6px; }
      .actions { display: flex; gap: 8px; margin-top: 16px; flex-wrap: wrap; }
      .hint { margin-top: 8px; color: #991b1b; font-size: 13px; }
      .month { width: 180px; }
      .tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 12px; margin-bottom: 16px; }
      .tile { background: #fff; border-radius: 8px; padding: 12px 16px; }
      .tile .value { font-size: 24px; font-weight: 600; }
      .tile.warn .value { color: #b91c1c; }
      table.days { width: 100%; border-collapse: collapse; font-size: 14px; }
      table.days th, table.days td { padding: 8px 12px; border-bottom: 1px solid #f0f0f0; text-align: left; }
      table.days th { color: #6b7280; font-weight: 500; }
      table.days tr.off td { background: #fafafa; color: #9ca3af; }
      .nowrap { white-space: nowrap; }
    `,
  ],
})
export class AttendanceComponent implements OnInit, OnDestroy {
  private api = inject(ApiService);
  private notify = inject(NotifyService);
  private auth = inject(AuthService);

  readonly canViewTimesheet = this.auth.hasRole('admin', 'director', 'manager');
  info = signal<TodayInfo | null>(null);
  sheet = signal<MonthSheet | null>(null);
  busy = signal(false);
  month = currentVnMonth();
  private now = signal(Date.now());
  /** Lệch giữa đồng hồ máy và máy chủ, để đồng hồ hiển thị đúng giờ chấm. */
  private offset = 0;
  private timer?: ReturnType<typeof setInterval>;

  clock = computed(() =>
    new Date(this.now() + this.offset).toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour12: false }),
  );
  dateLabel = computed(() =>
    new Date(this.now() + this.offset).toLocaleDateString('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      weekday: 'long',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }),
  );
  netClass = computed(() => {
    const t = this.info();
    if (!t || t.exempt || !t.enforceIp || t.remote) return 'info';
    return t.ipAllowed ? 'ok' : 'bad';
  });
  netIcon = computed(() => ({ ok: 'wifi', bad: 'wifi_off', info: 'info' })[this.netClass()]);
  netTitle = computed(() => {
    const t = this.info();
    if (!t) return '';
    if (t.exempt) return 'Tài khoản không thuộc diện chấm công';
    if (!t.enforceIp) return 'Chưa bật giới hạn mạng văn phòng';
    if (t.remote) return 'Bạn được chấm công từ xa';
    return t.ipAllowed ? 'Đang dùng mạng văn phòng' : 'Không phải mạng văn phòng';
  });

  ngOnInit() {
    this.timer = setInterval(() => this.now.set(Date.now()), 1000);
    this.loadToday();
    this.loadMonth();
  }

  ngOnDestroy() {
    clearInterval(this.timer);
  }

  loadToday() {
    this.api.get<TodayInfo>('/attendance/today').subscribe({
      next: (t) => {
        this.offset = new Date(t.serverTime).getTime() - Date.now();
        this.info.set(t);
      },
      error: (e) => this.notify.apiError(e),
    });
  }

  loadMonth() {
    if (!this.month) return;
    this.api.get<MonthSheet>('/attendance/month', { month: this.month }).subscribe({
      next: (s) => this.sheet.set(s),
      error: (e) => this.notify.apiError(e),
    });
  }

  punch(kind: 'check-in' | 'check-out') {
    this.busy.set(true);
    this.api.post(`/attendance/${kind}`).subscribe({
      next: () => {
        this.busy.set(false);
        this.notify.success(kind === 'check-in' ? 'Đã vào ca' : 'Đã ra ca');
        this.loadToday();
        if (this.month === currentVnMonth()) this.loadMonth();
      },
      error: (e) => {
        this.busy.set(false);
        this.notify.apiError(e);
        this.loadToday();
      },
    });
  }

  time = vnClock;
  label = (s: keyof typeof DAY_STATUS_LABELS) => DAY_STATUS_LABELS[s];
  weekday = (d: number) => WEEKDAYS_SHORT[d];

  statusLabel(t: TodayInfo) {
    return DAY_STATUS_LABELS[t.result.status] || (t.result.status === 'upcoming' ? 'Chưa chấm' : '');
  }

  note(c: MonthSheet['cells'][string]) {
    const parts: string[] = [];
    if (c.lateMinutes) parts.push(`Muộn ${c.lateMinutes}p`);
    if (c.earlyMinutes) parts.push(`Về sớm ${c.earlyMinutes}p`);
    if (c.offDayWork && c.credit) parts.push('Làm ngày nghỉ');
    if (c.adjusted) parts.push(`Điều chỉnh${c.note ? ': ' + c.note : ''}`);
    return parts.join(' · ') || (c.status === 'insufficient' ? describeCell(c) : '');
  }
}
