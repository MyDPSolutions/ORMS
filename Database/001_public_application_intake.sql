-- ORMS public rental application intake migration
-- Preserves the existing applications table while adding a stable external ID
-- and the complete submitted form payload for later ORMS review/edit workflows.

ALTER TABLE applications ADD COLUMN application_number TEXT;
ALTER TABLE applications ADD COLUMN source TEXT DEFAULT 'Manual';
ALTER TABLE applications ADD COLUMN submitted_at TEXT;
ALTER TABLE applications ADD COLUMN date_of_birth TEXT;
ALTER TABLE applications ADD COLUMN credit_authorized INTEGER DEFAULT 0;
ALTER TABLE applications ADD COLUMN applicant_signature TEXT;
ALTER TABLE applications ADD COLUMN payload_json TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_applications_application_number
ON applications(application_number)
WHERE application_number IS NOT NULL;
