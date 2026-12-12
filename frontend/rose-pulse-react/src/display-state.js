// Return translation keys only. A review result is not a booking decision.
// A receipt must pass its own recorded status, never the latest registration.
export function reviewLabel(review) {
  switch (review?.state ?? review) {
    case "awaiting_review":
    case "pending": return "Pending review";
    case "eligible": return "Review passed";
    case "correction_requested": return "Correction requested";
    case "rejected": return "Rejected";
    default: return "Unavailable";
  }
}

const state = (label, tone, next = null) => ({label, tone, next});

export function bookingDisplay(recordOrStatus, options = {}) {
  const record = typeof recordOrStatus === "string" ? {status:recordOrStatus} : recordOrStatus || {};
  const booking = options.booking ?? record.booking_state ?? record.status;
  const review = options.review ?? record.review ?? record.review_state;
  const offer = options.offer === undefined ? record.offer : options.offer;
  switch (booking) {
    case "pending":
      return (review?.state ?? review) === "correction_requested" || record.correction_reason
        ? state("Correction requested", "pending", "Review the requested changes.")
        : state("Pending review", "pending", "The organiser will review your application. No place is reserved.");
    case "waiting":
    case "waitlisted":
    case "offered": {
      if (record.offer_expired === true) return state("Offer expired", "waiting", "Refresh this application to confirm the current offer.");
      if (booking === "offered" || offer?.state === "offered") {
        const expiry = Date.parse(offer?.expires_at);
        if (!Number.isFinite(expiry) || offer?.state !== "offered" ||
            (offer.registration_id && offer.registration_id !== record.id))
          return state("Refresh to check the offer", "waiting");
        return expiry <= (options.now ?? Date.now())
          ? state("Offer expired", "waiting", "Refresh this application to confirm the current offer.")
          : state("Place on hold", "waiting", "Reply before the offer expires.");
      }
      return state("Waiting list", "waiting", "You are on the waiting list.");
    }
    case "approved":
    case "confirmed":
      return state("Confirmed", "approved", record.confirmation_method === "automatic"
        ? "Automatically confirmed" : "Your booking is confirmed.");
    case "rejected": return state("Rejected", "rejected", "The organiser declined this application.");
    case "cancelled": return state("Cancelled", "cancelled", "This application was cancelled.");
    case "expired": return state("Expired", "cancelled");
    case "checked_in": return state("Checked in", "approved");
    default: return state("Unavailable", "unknown", "Check your application for the latest status.");
  }
}
export const bookingLabel = (recordOrStatus, options) => bookingDisplay(recordOrStatus, options).label;

// The notifications API only sets external_delivery on a confirmed delivery.
// A local message or an accepted sending request cannot establish delivery.
export function deliveryLabel(message) {
  switch (message?.delivery_status) {
    case "delivered": return message.external_delivery === true ? "Delivered" : "Delivery unknown";
    case "accepted": return "Delivery awaiting confirmation";
    case "unknown": return "Delivery unknown";
    case "failed": return "Delivery failed";
    case "processing": return "Sending";
    default: return null;
  }
}
