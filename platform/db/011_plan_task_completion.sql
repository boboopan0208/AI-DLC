BEGIN;

ALTER TABLE dlc_plan_execution ADD COLUMN IF NOT EXISTS actual_completed_at timestamptz;
ALTER TABLE dlc_plan_status_event ADD COLUMN IF NOT EXISTS completed_before timestamptz;
ALTER TABLE dlc_plan_status_event ADD COLUMN IF NOT EXISTS completed_after timestamptz;

WITH completed AS (
    SELECT project_id, task_id, max(changed_at) AS stamp
    FROM dlc_plan_status_event WHERE after_status='已完成' GROUP BY project_id, task_id
)
UPDATE dlc_plan_execution current_task SET actual_completed_at=completed.stamp
FROM completed WHERE current_task.project_id=completed.project_id AND current_task.task_id=completed.task_id
AND current_task.status='已完成' AND current_task.actual_completed_at IS NULL;

COMMIT;
