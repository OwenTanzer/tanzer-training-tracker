CREATE TABLE grants (
  id TEXT PRIMARY KEY,
  client TEXT NOT NULL,
  tenant TEXT NOT NULL CHECK (tenant IN ('A','B')),
  challenge TEXT NOT NULL,
  invitation TEXT UNIQUE,
  expires INTEGER NOT NULL,
  requests INTEGER NOT NULL DEFAULT 0,
  last_used INTEGER,
  revoked INTEGER
);
