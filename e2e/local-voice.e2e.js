import { expect, test } from './app.mjs';

test('local microphone and briefing use only NectarOS speech routes', async ({ open, page }) => {
  let transcripts = 0, replies = 0, chats = 0;
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const ctx = new AudioContext();
      const tone = ctx.createOscillator();
      const output = ctx.createMediaStreamDestination();
      tone.connect(output);
      window.speakSample = async () => {
        await ctx.resume();
        tone.start();
        tone.stop(ctx.currentTime + 1.5);
      };
      return output.stream;
    };
    window.SpeechRecognition = class { constructor() { throw Error('Unexpected browser dictation'); } };
  });
  await page.route('**/api/maestro/brief', route => route.fulfill({json:{
    localConfigured:true, settings:{voiceProvider:'browser'}, snapshot:{facts:{},summary:'Your repair is complete.'},
  }}));
  await page.route('**/api/maestro/settings', route => {
    expect(route.request().postDataJSON()).toEqual({voiceProvider:'local', localVoice:'bm_fable'});
    return route.fulfill({json:route.request().postDataJSON()});
  });
  await page.route('**/api/hermes/chat',route=>{chats++;return route.abort();});
  await page.route('**/api/maestro/transcribe',route=>{
    expect(route.request().postDataBuffer().length).toBeGreaterThan(16000);
    transcripts++;
    return route.fulfill({json:{text:'Read my briefing.'}});
  });
  await page.route('**/api/maestro/speak',route=>{
    expect(route.request().postDataJSON()).toEqual({text:'Your repair is complete.',provider:'local',voice:'bm_fable'});
    replies++;
    const wave=Buffer.alloc(3244);
    wave.write('RIFF');
    wave.writeUInt32LE(3236,4);
    wave.write('WAVEfmt ',8);
    wave.writeUInt32LE(16,16);
    wave.writeUInt16LE(1,20);
    wave.writeUInt16LE(1,22);
    wave.writeUInt32LE(16000,24);
    wave.writeUInt32LE(32000,28);
    wave.writeUInt16LE(2,32);
    wave.writeUInt16LE(16,34);
    wave.write('data',36);
    wave.writeUInt32LE(3200,40);
    return route.fulfill({body:wave,contentType:'audio/wav'});
  });
  const errors=await open('/');
  await page.evaluate(()=>window.dispatchEvent(new Event('nectar:voice-maestro')));
  const modal=page.getByRole('dialog',{name:'Property Maestro'});
  await expect(modal).toHaveAttribute('data-theme', 'dark');
  await modal.getByLabel('Maestro voice').selectOption('bm_fable');
  await expect(modal.getByLabel('Maestro voice')).toHaveValue('bm_fable');
  await modal.getByRole('button',{name:'Talk',exact:true}).click();
  await expect(modal.getByText('Listening · pause to send')).toBeVisible();
  await page.evaluate(()=>window.speakSample());
  await expect.poll(()=>transcripts,{timeout:10000}).toBe(1);
  await expect(modal.getByText('Your repair is complete.')).toBeVisible();
  await expect.poll(()=>replies).toBe(1);
  await modal.getByRole('button',{name:'Read briefing locally'}).click();
  await expect.poll(()=>replies).toBe(2);
  expect(transcripts).toBe(1);
  expect(chats).toBe(0);
  expect(errors).toEqual([]);
});
