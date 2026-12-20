import { Component, inject, signal } from '@angular/core';
import { FormBuilder, Validators } from '@angular/forms';
import { AuthService } from '../../core/auth.service';
import { NotifyService } from '../../core/notify.service';
import { SHARED_IMPORTS } from '../../shared/material';

@Component({
  standalone: true,
  imports: [...SHARED_IMPORTS],
  template: `
    <div class="login-wrap">
      <mat-card class="login-card">
        <div class="logo"><mat-icon>lock_reset</mat-icon></div>
        <h1>Quên mật khẩu</h1>
        <ng-container *ngIf="!sent(); else done">
          <p class="muted">Nhập email đăng nhập, hệ thống sẽ gửi link đặt lại mật khẩu (hiệu lực 30 phút).</p>
          <form [formGroup]="form" (ngSubmit)="submit()">
            <mat-form-field appearance="outline" class="w-100">
              <mat-label>Email</mat-label>
              <input matInput formControlName="email" type="email" autocomplete="username" />
              <mat-error>Email không hợp lệ</mat-error>
            </mat-form-field>
            <button mat-flat-button color="primary" class="w-100 submit" [disabled]="loading()">
              {{ loading() ? 'Đang gửi...' : 'Gửi link đặt lại' }}
            </button>
          </form>
        </ng-container>
        <ng-template #done>
          <p>
            Nếu email <strong>{{ form.controls.email.value }}</strong> có trong hệ thống, link đặt lại mật khẩu
            đã được gửi. Vui lòng kiểm tra hộp thư (kể cả thư rác).
          </p>
          <p class="muted">Không nhận được email? Liên hệ quản trị viên để được cấp mật khẩu tạm.</p>
        </ng-template>
        <a mat-button routerLink="/login" class="back"><mat-icon>arrow_back</mat-icon> Quay lại đăng nhập</a>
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
      .back { margin-top: 16px; }
    `,
  ],
})
export class ForgotPasswordComponent {
  private auth = inject(AuthService);
  private notify = inject(NotifyService);

  form = inject(FormBuilder).nonNullable.group({ email: ['', [Validators.required, Validators.email]] });
  loading = signal(false);
  sent = signal(false);

  submit() {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    this.loading.set(true);
    this.auth.forgotPassword(this.form.getRawValue().email.trim()).subscribe({
      next: () => {
        this.loading.set(false);
        this.sent.set(true);
      },
      error: (e) => {
        this.loading.set(false);
        this.notify.apiError(e);
      },
    });
  }
}
