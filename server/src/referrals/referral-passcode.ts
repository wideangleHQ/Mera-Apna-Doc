/**
 * Invitation passcode (client's rule): first 3 letters of the PATIENT's name + last 4 digits of the PATIENT's mobile,
 * e.g. "Ravi Kumar", +919876543210 → "RAV3210". The doctor enters the name and mobile when inviting; the passcode
 * is embedded in the invitation link so the patient never types it.
 *
 * On its own the passcode is guessable, which is why sign-in also requires the invited mobile number: a forwarded
 * link does not let anyone else in (NFR-05 "single-patient binding").
 */
export function derivePasscode(name: string, mobile: string): string {
  const letters = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '') // strip accents: "Élise" → "Elise"
    .replace(/[^A-Za-z]/g, '')
    .toUpperCase()
    .slice(0, 3);
  const digits = mobile.replace(/\D/g, '').slice(-4);
  return `${letters}${digits}`;
}

/** Case- and space-insensitive comparison of what the link supplied with the expected passcode. */
export function passcodeMatches(supplied: unknown, expected: string): boolean {
  if (typeof supplied !== 'string') return false;
  return supplied.replace(/\s/g, '').toUpperCase() === expected;
}
