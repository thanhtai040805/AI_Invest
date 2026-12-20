/**
 * Side-effect OpenTelemetry bootstrap.
 * MUST be imported as line 1 of `src/app.ts` so HTTP, Express, and IORedis
 * instrumentations register before those modules are loaded by CommonJS require().
 * Strictly opt-in: does nothing (0 overhead) when OTEL_EXPORTER_OTLP_ENDPOINT is unset.
 */
import dotenv from 'dotenv';
import path from 'path';
import { initTelemetry } from './telemetry';

dotenv.config();
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

initTelemetry();
