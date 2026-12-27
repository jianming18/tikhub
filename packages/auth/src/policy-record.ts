import { legalVersions } from "@tikhub/shared";

export function currentPolicyRecord() {
  return {
    termsVersion: legalVersions.terms,
    privacyVersion: legalVersions.privacy,
    policiesAcceptedAt: new Date(),
  };
}

export function needsPolicyConsent(record: {
  termsVersion: string | null;
  privacyVersion: string | null;
  policiesAcceptedAt: Date | null;
}) {
  return (
    !record.policiesAcceptedAt ||
    record.termsVersion !== legalVersions.terms ||
    record.privacyVersion !== legalVersions.privacy
  );
}
