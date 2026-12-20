ALTER TABLE feedback DROP CONSTRAINT feedback_status_check,
  ADD CONSTRAINT feedback_status_check CHECK(status IN ('open','uat','done','dropped')),
  ADD COLUMN uat_result text CHECK(uat_result IN ('pass','fail')),
  ADD COLUMN uat_comment text;
