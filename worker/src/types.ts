export interface Env {
  DB: D1Database;
  FEEDBACK_WEBHOOK?: string;
  PHOTOS: R2Bucket;
  ALLOWED_ORIGINS: string;
}
