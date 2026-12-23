// Which of your email accounts a recipe sends from. Lists the accounts in Settings › Email.
import { Select } from '../../components/ui.jsx';
import { sendFromChoices } from '../../lib/sendFrom.js';
import { api, useLoad } from '../api.js';

export default function SendFrom({ value, onChange }) {
  const prefs = useLoad(() => api.get('/api/email/settings'), 'email-prefs');
  const { selected, options } = sendFromChoices(prefs.data?.accounts || [], value);
  return <Select label="Send from" value={selected} onChange={onChange} options={options} />;
}
