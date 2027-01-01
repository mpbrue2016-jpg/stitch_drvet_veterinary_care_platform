import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isMasterAdminAccount,
  isMasterAdminEmail,
} from '../src/lib/auth/master-admin';
import {
  formatCnpj,
  formatCpf,
  isValidCnpj,
  isValidCpf,
  parseCrmvIdentifier,
  parseLoginIdentifier,
} from '../src/lib/documents';
import { strongPasswordSchema } from '../src/lib/validations';

const VALID_TEST_CPF = '52998224725';
const VALID_TEST_CNPJ = '11222333000181';

test('validates real CPF and CNPJ check digits and rejects repeated sequences', () => {
  assert.equal(isValidCpf(VALID_TEST_CPF), true);
  assert.equal(isValidCpf('529.982.247-25'), true);
  assert.equal(isValidCpf('52998224726'), false);
  assert.equal(isValidCpf('11111111111'), false);
  assert.equal(isValidCpf('12345'), false);

  assert.equal(isValidCnpj(VALID_TEST_CNPJ), true);
  assert.equal(isValidCnpj('11.222.333/0001-81'), true);
  assert.equal(isValidCnpj('11222333000182'), false);
  assert.equal(isValidCnpj('00000000000000'), false);
  assert.equal(isValidCnpj('123456'), false);

  assert.equal(formatCpf(VALID_TEST_CPF), '529.982.247-25');
  assert.equal(formatCnpj(VALID_TEST_CNPJ), '11.222.333/0001-81');
});

test('parses CRMV formats with valid Brazilian UFs and rejects invalid regions', () => {
  assert.deepEqual(parseCrmvIdentifier('42189-SP'), {
    number: '42189',
    region: 'SP',
  });
  assert.deepEqual(parseCrmvIdentifier('CRMV-RJ 10293'), {
    number: '10293',
    region: 'RJ',
  });
  assert.deepEqual(parseCrmvIdentifier('mg/9988'), {
    number: '9988',
    region: 'MG',
  });
  assert.equal(parseCrmvIdentifier('XX-42189'), null);
  assert.equal(parseCrmvIdentifier('42189'), null);
});

test('parseLoginIdentifier enforces role-specific document rules', () => {
  // Tutor: CPF or Email (not CNPJ)
  const tutorCpf = parseLoginIdentifier('529.982.247-25', 'tutor');
  assert.equal(tutorCpf.ok, true);
  if (tutorCpf.ok) {
    assert.equal(tutorCpf.kind, 'cpf');
    assert.equal(tutorCpf.value, VALID_TEST_CPF);
  }
  assert.equal(parseLoginIdentifier(VALID_TEST_CNPJ, 'tutor').ok, false);
  assert.equal(parseLoginIdentifier('tutor@drvet.com', 'tutor').ok, true);

  // Partner: CNPJ or Email (not CPF)
  const partnerCnpj = parseLoginIdentifier('11.222.333/0001-81', 'partner');
  assert.equal(partnerCnpj.ok, true);
  if (partnerCnpj.ok) {
    assert.equal(partnerCnpj.kind, 'cnpj');
    assert.equal(partnerCnpj.value, VALID_TEST_CNPJ);
  }
  assert.equal(parseLoginIdentifier(VALID_TEST_CPF, 'partner').ok, false);

  // Veterinarian: CPF, CNPJ, CRMV/UF, or Email
  const vetCpf = parseLoginIdentifier(VALID_TEST_CPF, 'veterinarian');
  assert.equal(vetCpf.ok && vetCpf.kind === 'cpf', true);
  const vetCnpj = parseLoginIdentifier(VALID_TEST_CNPJ, 'veterinarian');
  assert.equal(vetCnpj.ok && vetCnpj.kind === 'cnpj', true);
  const vetCrmv = parseLoginIdentifier('CRMV-SP 42189', 'veterinarian');
  assert.equal(
    vetCrmv.ok && vetCrmv.kind === 'crmv' && vetCrmv.region === 'SP' && vetCrmv.value === '42189',
    true,
  );
  assert.equal(parseLoginIdentifier('vet@drvet.com', 'veterinarian').ok, true);

  // Admin: Email ONLY
  assert.equal(parseLoginIdentifier(VALID_TEST_CPF, 'admin').ok, false);
  assert.equal(parseLoginIdentifier(VALID_TEST_CNPJ, 'admin').ok, false);
  assert.equal(parseLoginIdentifier('42189-SP', 'admin').ok, false);
  assert.equal(parseLoginIdentifier('admin@drvet.com', 'admin').ok, true);
});

test('strongPasswordSchema requires length, uppercase, lowercase, number, and symbol', () => {
  assert.equal(strongPasswordSchema.safeParse('DrVet@2026').success, true);
  assert.equal(strongPasswordSchema.safeParse('drvet@2026').success, false);
  assert.equal(strongPasswordSchema.safeParse('DRVET@2026').success, false);
  assert.equal(strongPasswordSchema.safeParse('DrVet@xxxx').success, false);
  assert.equal(strongPasswordSchema.safeParse('DrVet2026').success, false);
  assert.equal(strongPasswordSchema.safeParse('Dr@1').success, false);
});

test('single Master Admin lock authorizes only the official Marco email', () => {
  assert.equal(isMasterAdminEmail('mpbrue2016@gmail.com'), true);
  assert.equal(isMasterAdminEmail('MPBRUE2016@GMAIL.COM'), true);
  assert.equal(isMasterAdminEmail('admin@drvet.local'), false);
  assert.equal(isMasterAdminEmail('outro@gmail.com'), false);
  assert.equal(isMasterAdminAccount('admin', 'mpbrue2016@gmail.com'), true);
  assert.equal(isMasterAdminAccount('admin', 'admin@drvet.local'), false);
  assert.equal(isMasterAdminAccount('tutor', 'mpbrue2016@gmail.com'), false);
});
