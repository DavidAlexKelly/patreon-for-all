/** Everything the organisation is likely to change lives here. */
export const site = {
  /** Working name. Change it here and it changes everywhere. */
  name: "Tuppence",
  description: "Pay creators monthly. The site takes only what it costs to run.",
};

export const pricing = {
  /** Share of each payment that covers running costs. A placeholder until the organisation sets it. */
  platformRate: 0.05,
  /** Stripe's standard UK card rate. */
  cardRate: 0.015,
  cardFixedPence: 20,
  /** Added on top of the creator's price. Confirm the treatment with an accountant. */
  vatRate: 0.2,
  minTierPence: 100,
  maxTierPence: 50_000,
};

/** How failed renewals are retried, in days after the first try. Access ends after the last one. */
export const retryDays = [1, 3, 6];
export const coolingOffDays = 14;
export const payoutDay = 5;
/** Smaller amounts wait and are added to the next month, because Stripe charges us about £2 for each creator paid in a month. */
export const minPayoutPence = 1000;

export const limits = {
  uploadBytes: 5 * 1024 ** 3,
  storageBytes: 100 * 1024 ** 3,
  partBytes: 8 * 1024 ** 2,
  messageLength: 2000,
  commentLength: 1000,
  bulkPosts: 200,
  pageSize: 20,
};
