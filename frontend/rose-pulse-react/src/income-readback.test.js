import {describe, expect, it, vi} from 'vitest';
import {createPhase2Api} from './phase2-api.js';
const id = '01K00000000000000000000001';
const at = '2026-11-28T12:00:00Z';
const base = {id, participant_id:id, event_id:1, created_by_user_id:id,
  channel:'online', status:'pending', created_at:at, updated_at:at,
  first_name:'Synthetic', last_name:'Income', supporting_documents:[],
  national_id:'DO-NOT-PROJECT', medical_record:'DO-NOT-PROJECT'};
const methods = ['getMyRegistrations','getOrganizerRegistrations','getRegistration'];
async function read(method, extra) {
  const record = {...base, ...extra};
  const response = method === 'getRegistration' ? record : [record];
  const fetchImpl = vi.fn().mockResolvedValue(new Response(JSON.stringify(response)));
  const api = createPhase2Api({fetchImpl});
  const result = method === 'getRegistration'
    ? await api[method](id,'synthetic-token') : await api[method]('synthetic-token');
  return method === 'getRegistration' ? result : result[0];
}
describe('authenticated income readback contract', () => {
  for (const method of methods) {
    it(method + ' retains explicit null and an existing income code without private profile fields', async () => {
      for (const income of [null, 'band_a']) {
        const result = await read(method,{income_band_code:income});
        expect(result).toHaveProperty('income_band_code',income);
        expect(result).not.toHaveProperty('national_id');
        expect(result).not.toHaveProperty('medical_record');
      }
    });
    it(method + ' distinguishes missing income from explicit null and rejects malformed values', async () => {
      expect(await read(method,{})).not.toHaveProperty('income_band_code');
      await expect(read(method,{income_band_code:17})).rejects.toMatchObject({kind:'contract'});
    });
  }
});
