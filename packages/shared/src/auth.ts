import { z } from "zod";

const email = z.string().trim().toLowerCase().pipe(z.email().max(254));
const password = z.string().min(8).max(128);

export const loginSchema = z.strictObject({
  email,
  password: z.string().min(1).max(128),
});

export const legalVersions = { terms: "1", privacy: "1" } as const;

const accountSchema = z.strictObject({
  email,
  name: z.string().trim().min(1).max(80),
  password,
  confirmPassword: z.string(),
});

function passwordsMatch(input: { password: string; confirmPassword: string }) {
  return input.password === input.confirmPassword;
}
const mismatch = {
  path: ["confirmPassword"],
  message: "Passwords do not match",
};

export const setupAdminSchema = accountSchema.refine(passwordsMatch, mismatch);
export const policyConsentSchema = z.strictObject({
  acceptedPolicies: z.boolean().refine((value) => value),
  termsVersion: z.literal(legalVersions.terms),
  privacyVersion: z.literal(legalVersions.privacy),
});
export const registrationSchema = accountSchema
  .extend(policyConsentSchema.shape)
  .refine(passwordsMatch, mismatch);

export const profileUpdateSchema = z.strictObject({
  name: registrationSchema.shape.name,
});

export const passwordChangeSchema = z
  .strictObject({
    currentPassword: loginSchema.shape.password,
    newPassword: password,
    confirmPassword: z.string(),
  })
  .refine(
    ({ newPassword, confirmPassword }) => newPassword === confirmPassword,
    {
      path: ["confirmPassword"],
      message: "Passwords do not match",
    },
  );

export const accountDeleteSchema = z.strictObject({ email });

export type ProfileUpdate = z.infer<typeof profileUpdateSchema>;
export type PasswordChange = z.infer<typeof passwordChangeSchema>;

export const passwordResetRequestSchema = z.strictObject({ email });

export const passwordResetSchema = z
  .strictObject({
    token: z.string().min(1).max(512),
    password,
    confirmPassword: z.string(),
  })
  .refine(passwordsMatch, mismatch);

export const authFlagsSchema = z.strictObject({
  initialized: z.boolean(),
  registrationEnabled: z.boolean(),
  smtpEnabled: z.boolean(),
});

export const preflightSchema = z.object({
  postgres: z.boolean(),
  environment: z.boolean(),
  migrations: z.boolean(),
  caddy: z.boolean(),
  postgresLatencyMs: z.number().nonnegative().nullable().optional(),
  defaultTier: z.boolean().optional(),
  caddyStatus: z.enum(["connected", "unconfigured", "unreachable"]).optional(),
});

export const authSuccessSchema = z.object({
  message: z.enum([
    "signedIn",
    "registered",
    "resetRequested",
    "adminCreated",
    "passwordReset",
    "signedOut",
  ]),
});

export type AuthFlags = z.infer<typeof authFlagsSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type RegistrationInput = z.infer<typeof registrationSchema>;
export type PasswordResetRequest = z.infer<typeof passwordResetRequestSchema>;
