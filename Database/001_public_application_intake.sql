-- ORMS public rental application intake migration
-- This migration is aligned to the current ORMS applications table.
-- Existing application fields (including date_of_birth and applicant_signature)
-- are preserved and are NOT recreated here.

ALTER TABLE applications ADD COLUMN application_number TEXT;
ALTER TABLE applications ADD COLUMN source TEXT DEFAULT 'Manual';
ALTER TABLE applications ADD COLUMN submitted_at TEXT;
ALTER TABLE applications ADD COLUMN credit_authorized INTEGER DEFAULT 0;
ALTER TABLE applications ADD COLUMN payload_json TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_applications_application_number
ON applications(application_number)
WHERE application_number IS NOT NULL;
