-- Contact capture from Gmail (Chrome extension). Addresses on these domains are personal, so the
-- extension doesn't offer a company for them and the server never matches a company by them.
-- Edited in Settings > Rules > "Contacts from email".
INSERT INTO settings (key, value) VALUES
  ('contact_capture', '{"freeEmailDomains":["gmail.com","googlemail.com","outlook.com","hotmail.com","hotmail.co.uk","live.com","live.co.uk","msn.com","yahoo.com","yahoo.co.uk","ymail.com","icloud.com","me.com","mac.com","aol.com","aol.co.uk","proton.me","protonmail.com","pm.me","gmx.com","gmx.co.uk","mail.com","zoho.com","btinternet.com","btopenworld.com","sky.com","talktalk.net","virginmedia.com","ntlworld.com","blueyonder.co.uk","tiscali.co.uk","plus.net","fastmail.com","hey.com"]}')
ON CONFLICT DO NOTHING;
