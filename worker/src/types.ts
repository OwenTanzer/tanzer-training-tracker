export interface Env {
  DB: D1Database;
  FEEDBACK_EMAIL?: SendEmail;
  FEEDBACK_FROM?: string;
  FEEDBACK_OWNER?: string;
  FEEDBACK_REVIEWER?: string;
  PHOTOS: R2Bucket;
  ALLOWED_ORIGINS: string;
}
