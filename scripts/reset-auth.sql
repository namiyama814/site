-- Run only when all passkeys have been lost. Content is preserved.
BEGIN TRANSACTION;
DELETE FROM sessions;
DELETE FROM tickets;
DELETE FROM credentials;
DELETE FROM recovery;
DELETE FROM owner;
DELETE FROM attempts;
COMMIT;
