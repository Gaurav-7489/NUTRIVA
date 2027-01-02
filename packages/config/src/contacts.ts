/**
 * The demo holds no personal data, so it accepts only contacts that are plainly made up. The
 * example domains are reserved and belong to nobody. Nothing is ever sent to either kind.
 */
export const isFictionalEmail = (email: string): boolean =>
  /@(?:[a-z0-9-]+\.)*example(?:\.com|\.org|\.net)?$/i.test(email);

export const isFictionalPhone = (phone: string): boolean => /^\+97150000\d{4}$/.test(phone);
