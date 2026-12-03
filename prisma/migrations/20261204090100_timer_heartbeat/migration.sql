-- §5.4: heartbeat from open tabs, for idle detection and "only while the app is open" prompts.
ALTER TABLE "timers" ADD COLUMN "last_seen_at" TIMESTAMP(3);
