import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import helmet from 'helmet';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';

/** Cấu hình dùng chung cho main.ts và e2e test. */
export function configureApp(app: INestApplication) {
  const config = app.get(ConfigService);
  const trustProxy = config.get<string>('trustProxy');
  if (trustProxy) {
    // Số (vd '1') là số proxy đứng trước; còn lại là danh sách IP/dải tin cậy
    const value = /^\d+$/.test(trustProxy) ? Number(trustProxy) : trustProxy;
    app.getHttpAdapter().getInstance().set('trust proxy', value);
  }
  app.setGlobalPrefix(config.get<string>('apiPrefix') ?? 'api/v1');
  app.use(helmet());
  app.enableCors({
    origin: config.get<string[]>('corsOrigin'),
    credentials: true,
    // Cho phép frontend đọc tên file khi tải CSV
    exposedHeaders: ['Content-Disposition'],
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.useGlobalFilters(new HttpExceptionFilter());
  return config;
}
