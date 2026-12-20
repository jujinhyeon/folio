CREATE TABLE browser_push_keys (
  singleton boolean PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  public_key text NOT NULL,
  private_key_enc bytea NOT NULL
);

CREATE TABLE browser_push_subscriptions (
  session_id uuid PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  endpoint_hash text NOT NULL UNIQUE,
  subscription_enc bytea NOT NULL
);
