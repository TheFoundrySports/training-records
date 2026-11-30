import {
  PASSWORD_REQUIREMENTS,
  validateStrongPassword,
  type ValidationResult,
} from '@/features/auth/lib/password-validation'

/**
 * Validate a password with the rules the server applies.
 *
 * `supabase/functions/admin-create-user` mirrors `PASSWORD_REQUIREMENTS` from
 * `src/features/auth/lib/password-validation.ts`: 8+ characters with an uppercase
 * letter, a lowercase letter, a number and a symbol (see `supabase/config.toml`,
 * `password_requirements = "lower_upper_letters_digits_symbols"`). The symbol is
 * any character that is not a letter, a digit or whitespace, the same set the
 * auth server accepts.
 */
export function validateCreateUserPassword(password: string): ValidationResult {
  const result = validateStrongPassword(password)
  if (!result.valid) return result

  if (!PASSWORD_REQUIREMENTS.test(password)) {
    return {
      valid: false,
      message:
        'Password must be 8+ characters with an uppercase letter, a lowercase letter, a number and a symbol',
    }
  }

  return { valid: true }
}
