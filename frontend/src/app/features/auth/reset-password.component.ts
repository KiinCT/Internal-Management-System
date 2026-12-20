import { Component, inject, signal } from '@angular/core';
import { AbstractControl, FormBuilder, ValidationErrors, Validators } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { NotifyService } from '../../core/notify.service';
import { SHARED_IMPORTS } from '../../shared/material';

function matchPassword(group: AbstractControl): ValidationErrors | null {
  return group.get('newPassword')?.value === group.get('confirm')?.value ? null : { mismatch: true };
}

@Component({
  standalone: true,
  imports: [...SHARED_IMPORTS],
  template: `
    <div class="login-wrap">
      <mat-card class="login-card">
        <div class="logo"><mat-icon>password</mat-icon></div>
        <h1>Đặt lại mật khẩu</h1>
        <ng-container *ngIf="token; else invalid">
          <form [formGroup]="form" (ngSubmit)="submit()">
            <mat-form-field appearance="outline" class="w-100">
              <mat-label>Mật khẩu mới (tối thiểu 6 ký tự)</mat-label>
              <input matInput type="password" formControlName="newPassword" autocomplete="new-password" />
            </mat-form-field>
            <mat-form-field appearance="outline" class="w-100">
              <mat-label>Nhập lại mật khẩu mới</mat-label>
              <input matInput type="password" formControlName="confirm" autocomplete="new-password" />
            </mat-form-field>
            <div class="text-danger mb-16" *ngIf="form.hasError('mismatch') && form.controls.confirm.dirty">
              Mật khẩu nhập lại không khớp
            </div>
            <div class="text-danger mb-16" *ngIf="error()">{{ error() }}</div>
            <button mat-flat-button color="primary" class="w-100 submit" [disabled]="form.invalid || loading()">
              {{ loading() ? 'Đang lưu...' : 'Đặt mật khẩu mới' }}
            </button>
          </form>
        </ng-container>
        <ng-template #invalid>
          <p class="text-danger">Link đặt lại mật khẩu không hợp lệ.</p>
        </ng-template>
        <a mat-button routerLink="/forgot-password" class="back" *ngIf="error() || !token">Gửi lại link mới</a>
        <a mat-button routerLink="/login" class="back"><mat-icon>arrow_back</mat-icon> Đăng nhập</a>
      </mat-card>
    </div>
  `,
  styles: [
    `
      .login-wrap { min-height: 100vh; display: grid; place-items: center; background: linear-gradient(135deg, #1e293b, #3b82f6); padding: 16px; }
      .login-card { width: 100%; max-width: 400px; padding: 32px 28px; text-align: center; }
      .logo mat-icon { font-size: 48px; width: 48px; height: 48px; color: #3b82f6; }
      h1 { font-size: 22px; margin: 8px 0 4px; }
      form { margin-top: 16px; text-align: left; }
      .submit { height: 44px; }
      .back { margin-top: 12px; }
    `,
  ],
})
export class ResetPasswordComponent {
  private auth = inject(AuthService);
  private router = inject(Router);
  private notify = inject(NotifyService);

  readonly token = inject(ActivatedRoute).snapshot.queryParamMap.get('token') ?? '';
  form = inject(FormBuilder).nonNullable.group(
    {
      newPassword: ['', [Validators.required, Validators.minLength(6)]],
      confirm: ['', Validators.required],
    },
    { validators: matchPassword },
  );
  loading = signal(false);
  error = signal('');

  submit() {
    this.loading.set(true);
    this.error.set('');
    this.auth.resetPassword(this.token, this.form.getRawValue().newPassword).subscribe({
      next: () => {
        this.notify.success('Đã đặt mật khẩu mới, vui lòng đăng nhập');
        this.router.navigate(['/login']);
      },
      error: (e) => {
        this.loading.set(false);
        const msg = e?.error?.message;
        this.error.set(Array.isArray(msg) ? msg.join('; ') : msg || 'Không đặt lại được mật khẩu');
      },
    });
  }
}
