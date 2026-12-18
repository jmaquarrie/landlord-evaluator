import { profileWriter, receiver } from './profiles.js';
const { HERMES_HOME: home, HERMES_BIN: binary, HERMES_WORKSHOP_KEY: key, HERMES_WORKSHOP_PORT: port } = process.env;
receiver(key, profileWriter({ home, binary })).listen(Number(port || 8769), '127.0.0.1');
