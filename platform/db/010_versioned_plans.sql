BEGIN;

CREATE TABLE IF NOT EXISTS dlc_project_plan (
    project_id bigint PRIMARY KEY REFERENCES dlc_project(id) ON DELETE CASCADE,
    active_version integer
);
CREATE TABLE IF NOT EXISTS dlc_plan_version (
    project_id bigint NOT NULL REFERENCES dlc_project_plan(project_id) ON DELETE CASCADE,
    number integer NOT NULL,
    based_on integer,
    request_id uuid NOT NULL,
    document jsonb NOT NULL,
    provenance jsonb,
    origin varchar(12) NOT NULL CHECK (origin IN ('manual', 'ai', 'simulation', 'legacy')),
    note varchar(500) NOT NULL,
    author varchar(120) NOT NULL,
    saved_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (project_id, number),
    UNIQUE (project_id, request_id)
);
CREATE TABLE IF NOT EXISTS dlc_plan_publication (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    project_id bigint NOT NULL,
    version integer NOT NULL,
    author varchar(120) NOT NULL,
    published_at timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (project_id, version) REFERENCES dlc_plan_version(project_id, number) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS dlc_plan_publication_version ON dlc_plan_publication(project_id, version, published_at DESC);

CREATE TABLE IF NOT EXISTS dlc_plan_execution (
    project_id bigint NOT NULL REFERENCES dlc_project_plan(project_id) ON DELETE CASCADE,
    task_id uuid NOT NULL,
    status varchar(12) NOT NULL CHECK (status IN ('待开始', '进行中', '阻塞', '已完成')),
    PRIMARY KEY (project_id, task_id)
);
CREATE TABLE IF NOT EXISTS dlc_plan_status_event (
    project_id bigint NOT NULL,
    task_id uuid NOT NULL,
    request_id uuid NOT NULL,
    before_status varchar(12) NOT NULL,
    after_status varchar(12) NOT NULL,
    author varchar(120) NOT NULL,
    changed_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (project_id, request_id),
    FOREIGN KEY (project_id, task_id) REFERENCES dlc_plan_execution(project_id, task_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS dlc_plan_task_events ON dlc_plan_status_event(project_id, task_id, changed_at DESC);
CREATE TABLE IF NOT EXISTS dlc_plan_work_log (
    project_id bigint NOT NULL,
    task_id uuid NOT NULL,
    request_id uuid NOT NULL,
    actor_id bigint NOT NULL,
    author varchar(120) NOT NULL,
    work_date date NOT NULL,
    hours numeric(5, 2) NOT NULL CHECK (hours > 0 AND hours <= 24),
    note varchar(500) NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (project_id, request_id),
    FOREIGN KEY (project_id, task_id) REFERENCES dlc_plan_execution(project_id, task_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS dlc_plan_task_work ON dlc_plan_work_log(project_id, task_id, work_date DESC);

COMMIT;
