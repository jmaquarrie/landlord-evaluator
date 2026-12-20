-- The existing done_at remains the source of truth for completion in all views.
ALTER TABLE tasks
  ADD COLUMN parent_id text,
  ADD COLUMN work_state text NOT NULL DEFAULT 'todo' CHECK (work_state IN ('todo','active','waiting')),
  ADD COLUMN priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('urgent','high','normal','low')),
  ADD COLUMN description text NOT NULL DEFAULT '',
  ADD COLUMN tags text[] NOT NULL DEFAULT '{}',
  ADD COLUMN checklist jsonb NOT NULL DEFAULT '[]',
  ADD COLUMN comments jsonb NOT NULL DEFAULT '[]',
  ADD UNIQUE (project_id,id),
  ADD FOREIGN KEY (project_id,parent_id) REFERENCES tasks(project_id,id);
CREATE INDEX tasks_parent ON tasks(parent_id);
