import React, {useCallback} from 'react';
import {tr} from './i18n/index.js';
import {ConfirmationPreference, usePreference} from './ParticipantWaitlist.jsx';
import {guestWaitlistRequest} from './waitlist-api.js';

export function GuestWaitlistPreference({grant, registrationId, disabled = false}) {
  const request = useCallback((change, signal) => guestWaitlistRequest(grant, registrationId, change, signal),
    [grant?.grant_token, grant?.registration_id, grant?.expires_at, registrationId]);
  const preference = usePreference(request, registrationId);
  const {state, value, retry} = preference;
  // The containing booking already owns active offers and their deadlines.
  if (state === 'ready' && (!value.editable || value.offer || value.offer_expired || value.confirmation_method)) return null;
  return <section aria-label={tr('Waiting list preference')}>
    {state === 'loading' ? <p role="status">{tr('Checking your preference…')}</p>
      : state === 'unavailable' ? <>
        <p role="alert">{tr('Could not load your preference. Check guest access and try again.')}</p>
        <button type="button" className="button button-quiet button-small" disabled={disabled}
          onClick={retry}>{tr('Retry')}</button>
      </> : <ConfirmationPreference preference={preference} disabled={disabled}/>}
  </section>;
}
