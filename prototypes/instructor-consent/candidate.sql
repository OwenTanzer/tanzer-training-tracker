CREATE TABLE agent_consent (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  session_row INTEGER NOT NULL,
  revision TEXT NOT NULL,
  registration TEXT NOT NULL,
  binding TEXT NOT NULL,
  client TEXT NOT NULL,
  dog TEXT NOT NULL,
  first_day TEXT NOT NULL,
  last_day TEXT NOT NULL,
  fields TEXT NOT NULL,
  pending_until INTEGER NOT NULL,
  approved INTEGER,
  expires INTEGER,
  redeemed INTEGER,
  handle TEXT UNIQUE,
  revoked INTEGER
);
CREATE INDEX consent_owner ON agent_consent(owner,approved);
CREATE INDEX consent_session ON agent_consent(session_row);
CREATE TRIGGER agent_logout BEFORE DELETE ON sessions BEGIN
  UPDATE agent_consent SET revoked=unixepoch() WHERE session_row=OLD.rowid AND revoked IS NULL;
END;
CREATE TRIGGER agent_rotation BEFORE UPDATE OF token,instructor_id,expires_at ON sessions BEGIN
  UPDATE agent_consent SET revoked=unixepoch() WHERE session_row=OLD.rowid AND revoked IS NULL;
END;
CREATE TABLE agent_access (
  id TEXT PRIMARY KEY,
  consent TEXT NOT NULL REFERENCES agent_consent(id) ON DELETE CASCADE,
  accessed INTEGER NOT NULL
);
CREATE INDEX access_consent ON agent_access(consent);
CREATE TRIGGER agent_purge BEFORE DELETE ON instructors BEGIN
  DELETE FROM agent_consent WHERE owner=OLD.id;
END;
CREATE TRIGGER agent_document_changed BEFORE UPDATE OF blob ON instructor_data BEGIN
  UPDATE agent_consent SET revoked=unixepoch() WHERE owner=OLD.instructor_id AND revoked IS NULL;
END;
CREATE TRIGGER agent_document_removed BEFORE DELETE ON instructor_data BEGIN
  UPDATE agent_consent SET revoked=unixepoch() WHERE owner=OLD.instructor_id AND revoked IS NULL;
END;
