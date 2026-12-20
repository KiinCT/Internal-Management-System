import { Component, inject, signal } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { ApiService } from '../../core/api.service';
import { NotifyService } from '../../core/notify.service';
import { SHARED_IMPORTS } from '../../shared/material';
import { DayCell, describeCell } from './attendance.models';

export interface AdjustData {
  userId: string;
  userName: string;
  date: string;
  cell?: DayCell;
}

@Component({
  standalone: true,
  imports: [...SHARED_IMPORTS],
  template: `
    <h2 mat-dialog-title>Điều chỉnh công</h2>
    <mat-dialog-content>
      <p>
        <strong>{{ data.userName }}</strong> · ngày {{ data.date.slice(8) }}/{{ data.date.slice(5, 7) }}/{{ data.date.slice(0, 4) }}
      </p>
      <p class="muted" *ngIf="current">Hiện tại: {{ current }}</p>
      <div class="row">
        <mat-form-field appearance="outline">
          <mat-label>Giờ vào</mat-label>
          <input matInput type="time" [(ngModel)]="checkIn" />
        </mat-form-field>
        <mat-form-field appearance="outline">
          <mat-label>Giờ ra</mat-label>
          <input matInput type="time" [(ngModel)]="checkOut" />
        </mat-form-field>
      </div>
      <mat-form-field appearance="outline" class="w-100">
        <mat-label>Lý do điều chỉnh</mat-label>
        <textarea matInput rows="2" [(ngModel)]="note" maxlength="500" required></textarea>
        <mat-hint>Người được điều chỉnh sẽ nhận thông báo kèm lý do này.</mat-hint>
      </mat-form-field>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button color="warn" *ngIf="data.cell?.checkIn" [disabled]="saving() || !note.trim()" (click)="save(true)">
        Xóa công ngày này
      </button>
      <span class="flex-1"></span>
      <button mat-button mat-dialog-close>Hủy</button>
      <button mat-flat-button color="primary" [disabled]="saving() || !checkIn || !note.trim()" (click)="save(false)">
        Lưu
      </button>
    </mat-dialog-actions>
  `,
  styles: [`.row { display: flex; gap: 12px; } .row mat-form-field { flex: 1; }`],
})
export class AdjustDialogComponent {
  readonly data = inject<AdjustData>(MAT_DIALOG_DATA);
  private ref = inject(MatDialogRef<AdjustDialogComponent>);
  private api = inject(ApiService);
  private notify = inject(NotifyService);

  checkIn = this.data.cell?.checkIn ?? '';
  checkOut = this.data.cell?.checkOut ?? '';
  note = '';
  saving = signal(false);
  readonly current = describeCell(this.data.cell);

  save(clear: boolean) {
    const body: Record<string, string> = { userId: this.data.userId, date: this.data.date, note: this.note.trim() };
    if (!clear) {
      body['checkIn'] = this.checkIn;
      if (this.checkOut) body['checkOut'] = this.checkOut;
    }
    this.saving.set(true);
    this.api.put('/attendance/records', body).subscribe({
      next: () => {
        this.notify.success(clear ? 'Đã xóa công' : 'Đã điều chỉnh công');
        this.ref.close(true);
      },
      error: (e) => {
        this.saving.set(false);
        this.notify.apiError(e);
      },
    });
  }
}
