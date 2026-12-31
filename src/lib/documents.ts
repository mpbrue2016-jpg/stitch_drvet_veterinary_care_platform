export const BRAZILIAN_UFS = new Set([
  'AC',
  'AL',
  'AP',
  'AM',
  'BA',
  'CE',
  'DF',
  'ES',
  'GO',
  'MA',
  'MT',
  'MS',
  'MG',
  'PA',
  'PB',
  'PR',
  'PE',
  'PI',
  'RJ',
  'RN',
  'RS',
  'RO',
  'RR',
  'SC',
  'SP',
  'SE',
  'TO',
]);

export function onlyDigits(value: string): string {
  return value.replace(/\D/g, '');
}

export function isValidUf(value: string): boolean {
  return BRAZILIAN_UFS.has(value.trim().toUpperCase());
}

export function isValidCpf(raw: string): boolean {
  const digits = onlyDigits(raw);
  if (digits.length !== 11) return false;
  if (/^(\d)\1{10}$/.test(digits)) return false;

  let sum = 0;
  for (let i = 0; i < 9; i += 1) {
    sum += Number(digits[i]) * (10 - i);
  }
  let remainder = (sum * 10) % 11;
  if (remainder === 10) remainder = 0;
  if (remainder !== Number(digits[9])) return false;

  sum = 0;
  for (let i = 0; i < 10; i += 1) {
    sum += Number(digits[i]) * (11 - i);
  }
  remainder = (sum * 10) % 11;
  if (remainder === 10) remainder = 0;
  return remainder === Number(digits[10]);
}

export function isValidCnpj(raw: string): boolean {
  const digits = onlyDigits(raw);
  if (digits.length !== 14) return false;
  if (/^(\d)\1{13}$/.test(digits)) return false;

  const weights1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  const weights2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];

  const calcDigit = (slice: string, weights: number[]) => {
    const sum = weights.reduce(
      (acc, weight, idx) => acc + Number(slice[idx]) * weight,
      0,
    );
    const mod = sum % 11;
    return mod < 2 ? 0 : 11 - mod;
  };

  const d1 = calcDigit(digits.slice(0, 12), weights1);
  if (d1 !== Number(digits[12])) return false;
  const d2 = calcDigit(digits.slice(0, 13), weights2);
  return d2 === Number(digits[13]);
}

export function formatCpf(raw: string): string {
  const digits = onlyDigits(raw).slice(0, 11);
  if (digits.length <= 3) return digits;
  if (digits.length <= 6) return `${digits.slice(0, 3)}.${digits.slice(3)}`;
  if (digits.length <= 9) {
    return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6)}`;
  }
  return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`;
}

export function formatCnpj(raw: string): string {
  const digits = onlyDigits(raw).slice(0, 14);
  if (digits.length <= 2) return digits;
  if (digits.length <= 5) return `${digits.slice(0, 2)}.${digits.slice(2)}`;
  if (digits.length <= 8) {
    return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5)}`;
  }
  if (digits.length <= 12) {
    return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8)}`;
  }
  return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-${digits.slice(12)}`;
}

export function formatCpfOrCnpj(raw: string): string {
  const digits = onlyDigits(raw);
  if (digits.length <= 11) return formatCpf(digits);
  return formatCnpj(digits);
}

export function maskDocumentForDisplay(
  type: 'cpf' | 'cnpj' | null | undefined,
  digits: string | null | undefined,
): string {
  if (!digits) return '';
  const clean = onlyDigits(digits);
  if (type === 'cpf' || clean.length === 11) {
    return formatCpf(clean);
  }
  if (type === 'cnpj' || clean.length === 14) {
    return formatCnpj(clean);
  }
  return digits;
}

export function parseCrmvIdentifier(
  raw: string,
): { number: string; region: string } | null {
  const cleaned = raw.trim().toUpperCase().replace(/^CRMV[\s\-/:]*/i, '');
  if (!cleaned) return null;

  // Format: SP-42189, SP 42189, SP/42189
  const regionFirst = cleaned.match(/^([A-Z]{2})[\s\-/:]*([0-9]{2,10}[A-Z]?)$/);
  if (regionFirst && isValidUf(regionFirst[1])) {
    return { region: regionFirst[1], number: regionFirst[2] };
  }

  // Format: 42189-SP, 42189/SP, 42189 SP
  const numberFirst = cleaned.match(/^([0-9]{2,10}[A-Z]?)[\s\-/:]*([A-Z]{2})$/);
  if (numberFirst && isValidUf(numberFirst[2])) {
    return { region: numberFirst[2], number: numberFirst[1] };
  }

  return null;
}

export type LoginPortalKind = 'tutor' | 'veterinarian' | 'partner' | 'admin';

export type ParsedLoginIdentifier =
  | { ok: true; kind: 'email'; value: string }
  | { ok: true; kind: 'cpf'; value: string }
  | { ok: true; kind: 'cnpj'; value: string }
  | { ok: true; kind: 'crmv'; value: string; region: string }
  | { ok: false; error: string };

const BASIC_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function parseLoginIdentifier(
  raw: string,
  portal: LoginPortalKind,
): ParsedLoginIdentifier {
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      ok: false,
      error:
        portal === 'admin'
          ? 'Informe seu e-mail de Administrador Master.'
          : portal === 'tutor'
            ? 'Informe seu CPF ou e-mail cadastrado.'
            : portal === 'partner'
              ? 'Informe o CNPJ ou e-mail cadastrado.'
              : 'Informe seu CPF, CNPJ, CRMV (ex.: 42189-SP) ou e-mail cadastrado.',
    };
  }

  if (trimmed.includes('@')) {
    const normalizedEmail = trimmed.toLowerCase();
    if (!BASIC_EMAIL_REGEX.test(normalizedEmail)) {
      return { ok: false, error: 'Informe um e-mail válido.' };
    }
    return { ok: true, kind: 'email', value: normalizedEmail };
  }

  if (portal === 'admin') {
    return {
      ok: false,
      error: 'O acesso Admin Master requer um e-mail válido.',
    };
  }

  // Try CRMV first for veterinarians when letters are present
  if (portal === 'veterinarian' && /[a-zA-Z]/.test(trimmed)) {
    const crmv = parseCrmvIdentifier(trimmed);
    if (crmv) {
      return {
        ok: true,
        kind: 'crmv',
        value: crmv.number,
        region: crmv.region,
      };
    }
    return {
      ok: false,
      error:
        'CRMV inválido. Informe no formato 42189-SP, SP-42189 ou use seu CPF, CNPJ ou e-mail.',
    };
  }

  const digits = onlyDigits(trimmed);

  if (portal === 'tutor') {
    if (digits.length === 11) {
      if (!isValidCpf(digits)) {
        return {
          ok: false,
          error: 'CPF inválido. Verifique os dígitos informados.',
        };
      }
      return { ok: true, kind: 'cpf', value: digits };
    }
    return {
      ok: false,
      error: 'Informe um CPF válido (11 dígitos) ou um e-mail válido.',
    };
  }

  if (portal === 'partner') {
    if (digits.length === 14) {
      if (!isValidCnpj(digits)) {
        return {
          ok: false,
          error: 'CNPJ inválido. Verifique os dígitos informados.',
        };
      }
      return { ok: true, kind: 'cnpj', value: digits };
    }
    return {
      ok: false,
      error: 'Informe um CNPJ válido (14 dígitos) ou um e-mail válido.',
    };
  }

  // portal === 'veterinarian' numeric input: accepts CPF (11) or CNPJ (14)
  if (digits.length === 11) {
    if (!isValidCpf(digits)) {
      return {
        ok: false,
        error: 'CPF inválido. Verifique os dígitos informados.',
      };
    }
    return { ok: true, kind: 'cpf', value: digits };
  }
  if (digits.length === 14) {
    if (!isValidCnpj(digits)) {
      return {
        ok: false,
        error: 'CNPJ inválido. Verifique os dígitos informados.',
      };
    }
    return { ok: true, kind: 'cnpj', value: digits };
  }

  return {
    ok: false,
    error:
      'Informe um CPF (11 dígitos), CNPJ (14 dígitos), CRMV com UF (ex.: 42189-SP) ou e-mail válido.',
  };
}
