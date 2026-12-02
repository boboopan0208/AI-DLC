ALTER TABLE dlc_artifact_revision ADD COLUMN IF NOT EXISTS prototype_approved_at timestamptz;

UPDATE dlc_artifact_revision
SET prototype_approved_at = COALESCE(completed_at, created_at)
WHERE kind = 'prototype' AND published_number IS NOT NULL AND prototype_approved_at IS NULL;
