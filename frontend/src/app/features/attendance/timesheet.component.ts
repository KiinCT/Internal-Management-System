import { Component, inject, OnInit, signal } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { LookupService } from '../../core/data.service';
import { Department } from '../../core/models';
import { NotifyService } from '../../core/notify.service';
import { SHARED_IMPORTS } from '../../shared/material';
import { AdjustDialogComponent, AdjustData } from './adjust-dialog.component';
import { currentVnMonth, DayCell, describeCell, Timesheet, TimesheetRow, todayVn, WEEKDAYS_SHORT } from './attendance.models';

@Component({
  standalone: true,
  imports: [...SHARED_IMPORTS],
  template: `
    <div class="page wide">
      <div class="page-header">
        <h1>Bảng công</h1>
        <div class="flex gap-8">
          <a mat-stroked-button routerLink="/attendance"><mat-icon>fingerprint</mat-icon> Chấm công</a>
          <button mat-stroked-button (click)="export()" [disabled]="!sheet()"><mat-icon>download</mat-icon> Xuất CSV</button>
        </div>
      </div>

      <div class="filters mb-16">
        <mat-form-field appearance="outline">
          <mat-label>Tháng</mat-label>
          <input matInput type="month" [(ngModel)]="month" (change)="load()" />
        </mat-form-field>
        <mat-form-field appearance="outline" *ngIf="privileged">
          <mat-label>Phòng ban</mat-label>
          <mat-select [(ngModel)]="departmentId" (selectionChange)="load()">
            <mat-option value="">Tất cả</mat-option>
            <mat-option *ngFor="let d of departments()" [value]="d._id">{{ d.name }}</mat-option>
          </mat-select>
        </mat-form-field>
        <mat-form-field appearance="outline">
          <mat-label>Tìm nhân sự</mat-label>
          <input matInput [(ngModel)]="search" />
        </mat-form-field>
        <div class="legend">
          <span><span class="att-sym s-full">X</span> Đủ công</span>
          <span><span class="att-sym s-half">½</span> Nửa công</span>
          <span><span class="att-sym s-leave">P</span> Nghỉ phép</span>
          <span><span class="att-sym s-absent">KP</span> Vắng</span>
          <span><span class="att-sym s-holiday">L</span> Lễ</span>
          <span><span class="att-sym s-missing_out">?</span> Quên chấm ra</span>
        </div>
      </div>

      <mat-progress-bar mode="indeterminate" *ngIf="loading()"></mat-progress-bar>
      <div class="table-wrap" *ngIf="sheet() as s">
        <table class="grid">
          <thead>
            <tr>
              <th class="name">Nhân sự</th>
              <th *ngFor="let d of s.days" [class.off]="!d.isWorkday" [matTooltip]="d.holidayName || ''">
                <div>{{ d.date.slice(8) }}</div>
                <div class="wd">{{ weekday(d.weekday) }}</div>
              </th>
              <th class="tot" matTooltip="Ngày công / công chuẩn">Công</th>
              <th class="tot" matTooltip="Nghỉ phép">P</th>
              <th class="tot" matTooltip="Vắng không phép">KP</th>
              <th class="tot" matTooltip="Số lần đi muộn (tổng phút)">Muộn</th>
              <th class="tot" matTooltip="Số lần về sớm">Sớm</th>
              <th class="tot" matTooltip="Quên chấm ra">?</th>
            </tr>
          </thead>
          <tbody>
            <tr *ngFor="let r of filtered()">
              <td class="name">
                <div class="strong">{{ r.user.fullName }}</div>
                <div class="muted">{{ deptName(r) }}</div>
              </td>
              <td
                *ngFor="let d of s.days"
                [class.off]="!d.isWorkday"
                [class.editable]="isAdmin && d.date <= today"
                [matTooltip]="describe(r.days[d.date])"
                (click)="adjust(r, d.date)"
              >
                <span class="att-sym" [ngClass]="'s-' + r.days[d.date].status" *ngIf="r.days[d.date].symbol">
                  {{ r.days[d.date].symbol }}
                </span>
                <span class="dot" *ngIf="r.days[d.date].lateMinutes || r.days[d.date].earlyMinutes"></span>
                <span class="adj" *ngIf="r.days[d.date].adjusted">✎</span>
              </td>
              <td class="tot strong">
                {{ r.totals.credit }}<span class="muted">/{{ s.standardDays }}</span>
                <div class="muted" *ngIf="r.totals.offDayCredit">+{{ r.totals.offDayCredit }}</div>
              </td>
              <td class="tot">{{ r.totals.leaveDays || '' }}</td>
              <td class="tot" [class.text-danger]="r.totals.absentDays">{{ r.totals.absentDays || '' }}</td>
              <td class="tot">
                <ng-container *ngIf="r.totals.lateCount">{{ r.totals.lateCount }} <span class="muted">({{ r.totals.lateMinutes }}p)</span></ng-container>
              </td>
              <td class="tot">{{ r.totals.earlyCount || '' }}</td>
              <td class="tot">{{ r.totals.missingOut || '' }}</td>
            </tr>
          </tbody>
        </table>
        <div class="empty" *ngIf="!filtered().length">Không có nhân sự</div>
      </div>
      <p class="muted mt-16">
        Chấm đỏ: có đi muộn / về sớm. ✎: đã được quản trị viên điều chỉnh.
        <span *ngIf="isAdmin">Bấm vào một ô để sửa công.</span>
      </p>
    </div>
  `,
  styles: [
    `
      .wide { max-width: none; }
      .legend { display: flex; gap: 12px; flex-wrap: wrap; font-size: 13px; color: #4b5563; }
      table.grid { border-collapse: separate; border-spacing: 0; font-size: 13px; min-width: 100%; }
      table.grid th, table.grid td { border-bottom: 1px solid #f0f0f0; padding: 6px 4px; text-align: center; white-space: nowrap; position: relative; }
      table.grid th { color: #6b7280; font-weight: 500; position: sticky; top: 0; background: #fff; z-index: 1; }
      table.grid th:not(.name):not(.tot), table.grid td:not(.name):not(.tot) { min-width: 30px; }
      table.grid .wd { font-size: 11px; color: #9ca3af; }
      table.grid .off { background: #f9fafb; }
      table.grid .name { text-align: left; position: sticky; left: 0; background: #fff; z-index: 2; min-width: 180px; padding-left: 12px; border-right: 1px solid #eee; }
      table.grid .tot { padding: 6px 10px; border-left: 1px solid #f0f0f0; }
      table.grid td.editable { cursor: pointer; }
      table.grid td.editable:hover { background: #eef2ff; }
      .strong { font-weight: 600; }
      .dot { position: absolute; top: 3px; right: 3px; width: 6px; height: 6px; border-radius: 50%; background: #ef4444; }
      .adj { position: absolute; bottom: 0; right: 2px; font-size: 10px; color: #6366f1; }
    `,
  ],
})
export class TimesheetComponent implements OnInit {
  private api = inject(ApiService);
  private notify = inject(NotifyService);
  private dialog = inject(MatDialog);
  private lookup = inject(LookupService);
  private auth = inject(AuthService);

  readonly privileged = this.auth.hasRole('admin', 'director');
  readonly isAdmin = this.auth.hasRole('admin');
  readonly today = todayVn();
  month = currentVnMonth();
  departmentId = '';
  search = '';
  sheet = signal<Timesheet | null>(null);
  loading = signal(false);
  departments = signal<Department[]>([]);

  ngOnInit() {
    if (this.privileged) this.lookup.departments().subscribe((d) => this.departments.set(d));
    this.load();
  }

  private params() {
    return { month: this.month, ...(this.departmentId ? { departmentId: this.departmentId } : {}) };
  }

  load() {
    if (!this.month) return;
    this.loading.set(true);
    this.api.get<Timesheet>('/attendance/timesheet', this.params()).subscribe({
      next: (s) => {
        this.sheet.set(s);
        this.loading.set(false);
      },
      error: (e) => {
        this.loading.set(false);
        this.notify.apiError(e);
      },
    });
  }

  filtered() {
    const rows = this.sheet()?.rows ?? [];
    const q = this.search.trim().toLowerCase();
    return q ? rows.filter((r) => `${r.user.fullName} ${r.user.email ?? ''}`.toLowerCase().includes(q)) : rows;
  }

  export() {
    this.api.saveFile('/attendance/timesheet/export', this.params(), `bang-cong-${this.month}.csv`).subscribe({
      error: (e) => this.notify.apiError(e),
    });
  }

  adjust(r: TimesheetRow, date: string) {
    if (!this.isAdmin || date > this.today) return;
    const data: AdjustData = { userId: r.user._id, userName: r.user.fullName, date, cell: r.days[date] };
    this.dialog
      .open(AdjustDialogComponent, { data, width: '460px' })
      .afterClosed()
      .subscribe((changed) => changed && this.load());
  }

  deptName(r: TimesheetRow) {
    const d = r.user.departmentId;
    return d && typeof d === 'object' ? d.name : '';
  }

  describe = (c?: DayCell) => describeCell(c);
  weekday = (d: number) => WEEKDAYS_SHORT[d];
}
