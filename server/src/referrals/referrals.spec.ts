import { DoctorServiceStatus } from '@prisma/client';
import { isAcceptingNewConsultations } from './doctor-availability';
import { describeLanguages, normaliseInvitationLanguages } from './languages';
import { REFERRAL_CODE_LENGTH, generateReferralCode, normaliseReferralCode } from './referral-code';

describe('referral codes', () => {
  it('are 8 characters from an unambiguous alphabet, and random', () => {
    const codes = new Set(Array.from({ length: 2000 }, generateReferralCode));
    expect(codes.size).toBe(2000);
    for (const c of codes) {
      expect(c).toHaveLength(REFERRAL_CODE_LENGTH);
      expect(c).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]+$/); // no 0, O, 1, I, L
    }
  });

  it.each([
    ['k7mq2xpa', 'K7MQ2XPA'],
    [' K7MQ-2XPA ', 'K7MQ2XPA'],
    ['k7mq 2xpa', 'K7MQ2XPA'],
  ])('normalises %p', (input, expected) => expect(normaliseReferralCode(input)).toBe(expected));

  it.each(['', 'ABC', 'K7MQ2XPA9', 'K7MQ2XP0', 'K7MQ2XPI', "K7MQ';--", null, 12345678, '../../../'])(
    'rejects malformed %p without a lookup',
    (input) => expect(normaliseReferralCode(input)).toBeNull(),
  );
});

describe('invitation languages', () => {
  it('always include English first, keep a stable order, drop duplicates and unknown codes', () => {
    expect(normaliseInvitationLanguages(['mr', 'hi', 'hi', 'xx', 'en'])).toEqual(['en', 'hi', 'mr']);
    expect(normaliseInvitationLanguages([])).toEqual(['en']);
  });

  it('describe codes with their names', () => {
    expect(describeLanguages(['en', 'ta'])).toEqual([
      { code: 'en', name: 'English' },
      { code: 'ta', name: 'Tamil (தமிழ்)' },
    ]);
  });
});

describe('doctor availability for new consultations', () => {
  it.each([
    [DoctorServiceStatus.TRIAL, null, true],
    [DoctorServiceStatus.ACTIVE, null, true],
    [DoctorServiceStatus.BUFFER, null, false],
    [DoctorServiceStatus.HARD_PAUSED, null, false],
    [DoctorServiceStatus.ACTIVE, new Date(), false], // deleted
  ])('%s, deleted=%p → %p', (serviceStatus, deletedAt, expected) => {
    // Subscription facts in good standing (trial running), so only the stored status / deletion decide.
    const now = Date.now();
    const facts = {
      trialEndsAt: new Date(now + 10 * 86_400_000),
      onboardingDueAt: new Date(now + 40 * 86_400_000),
      onboardingPaidAt: null,
      planPaidThrough: null,
    };
    expect(isAcceptingNewConsultations({ serviceStatus, deletedAt, ...facts })).toBe(expected);
  });
});

describe('invitation passcode (first 3 letters of patient name + last 4 digits of patient mobile)', () => {
  // Imported here to keep this block self-contained.
  const { derivePasscode, passcodeMatches } = require('./referral-passcode') as typeof import('./referral-passcode');

  it.each([
    ['Ravi Kumar', '+919876543210', 'RAV3210'],
    ['kavya rao', '+919812345678', 'KAV5678'],
    ["D'Souza Anil", '+919000001111', 'DSO1111'], // punctuation skipped
    ['Élise Roy', '+919000002222', 'ELI2222'], // accents removed
    ['Al', '+919000003333', 'AL3333'], // shorter names use what is there
  ])('%s / %s → %s', (name, mobile, expected) => {
    expect(derivePasscode(name, mobile)).toBe(expected);
  });

  it('matches ignoring case and spaces, rejects anything else', () => {
    expect(passcodeMatches(' ash 3210 ', 'ASH3210')).toBe(true);
    expect(passcodeMatches('ASH3211', 'ASH3210')).toBe(false);
    expect(passcodeMatches(undefined, 'ASH3210')).toBe(false);
    expect(passcodeMatches('', 'ASH3210')).toBe(false);
  });
});
