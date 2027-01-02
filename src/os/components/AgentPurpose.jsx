import { Select } from '../../components/ui.jsx';
const choices = [
  ['', 'Custom message', ''],
  ['book', 'Book a viewing', 'I would like to arrange a viewing. Could you send me the available dates and times?'],
  ['cancel', 'Cancel appointment', 'I need to cancel my viewing. Could you confirm the cancellation?'],
  ['details', 'Request more details', 'Could you share the full particulars, tenure and any known issues with the property?'],
  ['change', 'Reschedule viewing', 'Could you suggest alternative times for my viewing?'],
];
export default function AgentPurpose({ value, onChange }) {
  return (
    <Select
      label="Message type"
      value={value}
      options={choices.map(([value, label]) => ({ value, label }))}
      onChange={(key) => onChange(key, choices.find(([id]) => id === key)[2])}
    />
  );
}
