'use client';

import { CheckCircle2, Circle, Info } from 'lucide-react';

export interface PasswordRuleStatus {
  id: string;
  label: string;
  met: boolean;
}

export function evaluatePasswordRules(password: string): PasswordRuleStatus[] {
  return [
    {
      id: 'length',
      label: 'Mínimo de 8 caracteres',
      met: password.length >= 8,
    },
    {
      id: 'upper',
      label: '1 letra maiúscula (A-Z)',
      met: /[A-Z]/.test(password),
    },
    {
      id: 'lower',
      label: '1 letra minúscula (a-z)',
      met: /[a-z]/.test(password),
    },
    {
      id: 'number',
      label: '1 número (0-9)',
      met: /\d/.test(password),
    },
    {
      id: 'symbol',
      label: '1 sinal especial (!@#$%&*)',
      met: /[^A-Za-z0-9\s]/.test(password),
    },
  ];
}

export function PasswordRequirementsHint({
  password,
}: {
  password: string;
}) {
  const rules = evaluatePasswordRules(password);
  const metCount = rules.filter((r) => r.met).length;
  const strengthLabel =
    password.length === 0
      ? 'Aguardando'
      : metCount <= 2
        ? 'Fraca'
        : metCount <= 4
          ? 'Quase lá'
          : 'Senha forte';
  const strengthColor =
    password.length === 0
      ? 'bg-slate-200'
      : metCount <= 2
        ? 'bg-red-500'
        : metCount <= 4
          ? 'bg-amber-500'
          : 'bg-emerald-600';

  return (
    <div
      aria-live="polite"
      className="rounded-2xl border border-slate-200 bg-[#f6faff] p-3.5 text-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 font-bold text-[#153b50]">
          <Info className="h-3.5 w-3.5 text-[#087a68]" />
          Como criar sua senha
        </span>
        <span
          className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
            metCount === 5
              ? 'bg-emerald-100 text-emerald-800'
              : password.length > 0 && metCount <= 2
                ? 'bg-red-100 text-red-700'
                : password.length > 0
                  ? 'bg-amber-100 text-amber-800'
                  : 'bg-slate-200/80 text-slate-600'
          }`}
        >
          {strengthLabel}
        </span>
      </div>

      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
        <div
          className={`h-full transition-all duration-200 ${strengthColor}`}
          style={{ width: `${(metCount / rules.length) * 100}%` }}
        />
      </div>

      <ul className="mt-2.5 grid gap-1">
        {rules.map((rule) => (
          <li
            className={`flex items-center gap-1.5 transition ${
              rule.met ? 'font-semibold text-emerald-800' : 'text-slate-600'
            }`}
            key={rule.id}
          >
            {rule.met ? (
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
            ) : (
              <Circle className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            )}
            <span>{rule.label}</span>
          </li>
        ))}
      </ul>

      <p className="mt-2 border-t border-slate-200/80 pt-2 text-[11px] text-slate-500">
        Exemplo seguro: <span className="font-mono font-semibold text-[#153b50]">DrVet@2026</span>
      </p>
    </div>
  );
}
