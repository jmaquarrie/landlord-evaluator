-- Add optional start_on date to tasks for Gantt chart scheduling and bar resizing.
ALTER TABLE tasks
  ADD COLUMN IF NOT EXISTS start_on date;
