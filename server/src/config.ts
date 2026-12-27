
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');

dotenv.config({ path: path.join(repoRoot, '.env') });

const nodeEnv = process.env.NODE_ENV ?? 'development';

export const config = {
  port: Number(process.env.PORT ?? 4000),

  host: process.env.HOST ?? '127.0.0.1',

  nodeEnv,

  databaseUrl: process.env.DATABASE_URL ?? '',

  allowEvalToken:
    process.env.ALLOW_EVAL_TOKEN !== undefined
      ? process.env.ALLOW_EVAL_TOKEN === 'true'
      : nodeEnv !== 'production',

  autoSeed: process.env.AUTO_SEED !== 'false',

  tokenTtlHours: Number(process.env.TOKEN_TTL_HOURS ?? 72),

  confirmationTtlMinutes: Number(
    process.env.CONFIRMATION_TTL_MINUTES ?? 10
  ),

  // Disable background timers in serverless production environments.
  simulatorEnabled:
    process.env.SIMULATOR_ENABLED !== undefined
      ? process.env.SIMULATOR_ENABLED === 'true'
      : nodeEnv !== 'production',

  simulatorTickMs: Number(process.env.SIMULATOR_TICK_MS ?? 8000),

  genieProvider: (process.env.GENIE_PROVIDER ?? 'local') as
    | 'local'
    | 'openai',

  openAiApiKey: process.env.OPENAI_API_KEY ?? '',

  openAiModel: process.env.OPENAI_MODEL ?? 'gpt-4o-mini',

  webOrigin: process.env.WEB_ORIGIN ?? 'http://localhost:5173',

  repoRoot,
};

export const SUPPORTED_CITIES = [
  'Hyderabad',
  'Bengaluru',
  'Mumbai',
  'Delhi',
  'Chennai',
  'Pune',
] as const;

export type SupportedCity = (typeof SUPPORTED_CITIES)[number];

export const CITY_DEFAULT_COORDS: Record<
  SupportedCity,
  { lat: number; lng: number }
> = {
  Hyderabad: { lat: 17.4399, lng: 78.4983 },
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
  Pune: { lat: 18.5204, lng: 73.8567 },
};
