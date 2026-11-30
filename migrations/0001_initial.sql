CREATE TABLE projects (slug TEXT PRIMARY KEY NOT NULL);
CREATE TABLE messages (
  id TEXT PRIMARY KEY NOT NULL,
  project TEXT NOT NULL REFERENCES projects(slug) ON DELETE CASCADE,
  recipient TEXT NOT NULL,
  sender TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  received_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX messages_recipient_received ON messages(recipient, received_at DESC);
CREATE INDEX messages_project_received ON messages(project, received_at DESC);
CREATE INDEX messages_received ON messages(received_at DESC);
CREATE INDEX messages_expiration ON messages(expires_at);
