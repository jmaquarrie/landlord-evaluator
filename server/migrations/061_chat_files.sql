-- Files sent with a chat message. They wait in the chat (attachments.record_type = 'chat') until
-- they are saved to a record; the message keeps pointing at them wherever they go.
ALTER TABLE chat_messages ADD COLUMN file_ids text[] NOT NULL DEFAULT '{}';
