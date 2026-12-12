import React from "react";

// Reserve a single slot even while a private read temporarily disables its action.
export function ActionBar({busy = false, children}) {
  if (!children) return null;
  return <div className="event-primary" data-action-slot="true" aria-busy={busy}>
    {children}
  </div>;
}
