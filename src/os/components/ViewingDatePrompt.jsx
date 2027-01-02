import { useState, useEffect } from 'react';
import { Button, Modal, TextInput } from '../../components/ui.jsx';
import { api, serverConfigured, useLoad } from '../api.js';
import { ErrorNotice } from '../components.jsx';

export default function ViewingDatePrompt({ deal, close, save }) {
  const [day, setDay] = useState('');
  const load = useLoad(
    () => (serverConfigured() && !deal.sample ? api.get('/api/viewings', { deal_id: deal.id }) : Promise.resolve([])),
    'stage-visits-' + deal.id,
  );
  const known = load.data?.some((v) => v.status !== 'cancelled' && v.scheduled_for);
  useEffect(() => {
    if (known || deal.viewing?.on) close();
  }, [known, deal.viewing?.on, close]);
  if (known || deal.viewing?.on || load.loading) return null;
  return (
    <Modal
      open
      title="Viewing date"
      onClose={close}
      footer={
        <>
          <Button onClick={close}>Later</Button>
          <Button
            disabled={!day}
            onClick={() => {
              save(day);
              close();
            }}
          >
            Save date
          </Button>
        </>
      }
    >
      <ErrorNotice error={load.error} onRetry={load.reload} />
      <TextInput label={'When is the viewing for ' + deal.address + '?'} type="date" value={day} onChange={setDay} />
    </Modal>
  );
}
