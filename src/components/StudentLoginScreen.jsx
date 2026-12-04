import React, { useState, useEffect } from 'react';
import {
  Lock,
  Mail,
  Eye,
  EyeOff,
  ArrowLeft,
  ArrowRight,
  ShieldCheck,
  Phone,
  Sparkles,
  UserCheck,
  CheckCircle2,
} from 'lucide-react';
import { BRAND_CONFIG, getWhatsAppUrl } from '../data/blackData';
import {
  authenticateStudent,
  registerStudentFirstAccess,
  loginAsDemoStudent,
  validateStrongPassword,
  formatCpfInput,
  validateCpf,
  isSupabaseConfigured,
} from '../services/lmsContentService';
import {
  requestSupabasePasswordReset,
  updateSupabasePassword,
  subscribeSupabaseAuthChanges,
} from '../services/supabaseAuthService';

export default function StudentLoginScreen({ onLoginSuccess, onBackToLanding }) {
  const [authMode, setAuthMode] = useState('login'); // 'login' | 'primeiro_acesso' | 'recovery'
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [infoMsg, setInfoMsg] = useState('');

  useEffect(() => {
    const searchParams = new URLSearchParams(window.location.search);
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const authErr = searchParams.get('error_description') || hashParams.get('error_description') || searchParams.get('error') || hashParams.get('error');
    if (authErr) {
      setErrorMsg('O link de acesso/confirmação expirou ou já foi utilizado. Solicite um novo link ou faça login.');
      const cleanUrl = new URL(window.location.href);
      ['error', 'error_code', 'error_description'].forEach((k) => cleanUrl.searchParams.delete(k));
      cleanUrl.hash = '';
      window.history.replaceState(window.history.state || {}, '', cleanUrl.toString());
    }
    return subscribeSupabaseAuthChanges(({ event }) => {
      if (event === 'PASSWORD_RECOVERY') {
        setAuthMode('recovery');
        setErrorMsg('');
        setInfoMsg('Link validado! Crie abaixo sua nova senha de acesso.');
      }
    });
  }, []);

  const handleResetPasswordClick = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    setInfoMsg('');
    if (!isSupabaseConfigured()) {
      window.open(
        getWhatsAppUrl(
          'Olá! Sou aluno da Turma de Socorrista APH (200h) e preciso recuperar/redefinir minha senha de acesso ao Portal do Aluno.'
        ),
        '_blank',
        'noopener,noreferrer'
      );
      return;
    }
    if (!identifier.trim()) {
      setErrorMsg('Digite seu CPF ou e-mail acima para receber o link de redefinição.');
      return;
    }
    setLoading(true);
    const res = await requestSupabasePasswordReset({ email: identifier, view: 'aluno' });
    setLoading(false);
    if (!res.ok) {
      setErrorMsg(res.error);
      return;
    }
    setInfoMsg(`Enviamos um link de redefinição para ${res.email}. Verifique sua caixa de entrada.`);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    setInfoMsg('');

    if (authMode === 'recovery') {
      const pwdCheck = validateStrongPassword(password);
      if (!pwdCheck.valid) {
        setErrorMsg(pwdCheck.error);
        return;
      }
      if (password !== confirmPassword) {
        setErrorMsg('As senhas digitadas não conferem. Verifique e tente novamente.');
        return;
      }
      setLoading(true);
      const res = await updateSupabasePassword(password);
      setLoading(false);
      if (!res.ok) {
        setErrorMsg(res.error);
        return;
      }
      setAuthMode('login');
      setPassword('');
      setConfirmPassword('');
      setInfoMsg('Nova senha salva! Entre abaixo com seu CPF ou e-mail.');
      return;
    }

    if (authMode === 'primeiro_acesso') {
      if (!fullName.trim() || !identifier.trim()) {
        setErrorMsg('Preencha seu nome completo e seu CPF ou e-mail de matrícula.');
        return;
      }
      const pwdCheck = validateStrongPassword(password);
      if (!pwdCheck.valid) {
        setErrorMsg(pwdCheck.error);
        return;
      }
      if (password !== confirmPassword) {
        setErrorMsg('As senhas digitadas não conferem. Verifique e tente novamente.');
        return;
      }
      setLoading(true);
      const res = await registerStudentFirstAccess({
        identifier,
        password,
        fullName: fullName.trim(),
        rememberMe: true,
      });
      setLoading(false);
      if (!res.ok) {
        setErrorMsg(res.error);
        return;
      }
      if (res.needsEmailConfirmation) {
        setInfoMsg(res.message);
        setAuthMode('login');
        return;
      }
      onLoginSuccess(res.session);
      return;
    }

    setLoading(true);
    const res = await authenticateStudent({ identifier, password, rememberMe });
    setLoading(false);
    if (!res.ok) {
      setErrorMsg(res.error);
      return;
    }
    onLoginSuccess(res.session);
  };

  const handleDemoAccess = () => {
    const session = loginAsDemoStudent();
    onLoginSuccess(session);
  };

  return (
    <div className="relative min-h-screen bg-[#050505] text-white flex items-center justify-center px-4 py-10 pb-20 overflow-hidden">
      {/* Feixes Diagonais Vermelhos nos Cantos */}
      <div
        className="pointer-events-none absolute -top-12 -left-16 w-64 h-64 opacity-85 z-0"
        aria-hidden="true"
      >
        <div className="w-5 h-72 bg-gradient-to-b from-[#ED101C] via-[#ED101C]/70 to-transparent rotate-[32deg] transform origin-top-left shadow-[0_0_28px_#ED101C]" />
        <div className="w-2 h-64 bg-gradient-to-b from-[#ED101C]/85 to-transparent rotate-[32deg] transform origin-top-left translate-x-7 -translate-y-64" />
      </div>

      <div
        className="pointer-events-none absolute -bottom-16 -right-12 w-72 h-72 opacity-85 z-0"
        aria-hidden="true"
      >
        <div className="w-5 h-72 bg-gradient-to-t from-[#ED101C] via-[#ED101C]/70 to-transparent rotate-[32deg] transform origin-bottom-right translate-x-44 shadow-[0_0_28px_#ED101C]" />
        <div className="w-2 h-64 bg-gradient-to-t from-[#ED101C]/85 to-transparent rotate-[32deg] transform origin-bottom-right translate-x-34 -translate-y-72" />
      </div>

      {/* Fundo Cinematográfico dos Socorristas */}
      <div className="pointer-events-none absolute inset-0 z-0" aria-hidden="true">
        <img
          src="/assets/hero-bg-socorristas.jpg"
          alt=""
          className="w-full h-full object-cover opacity-30 blur-[2px] scale-105"
        />
        <div className="absolute inset-0 bg-gradient-to-b from-[#050505]/85 via-[#050505]/70 to-[#050505]" />
      </div>

      {/* Card Principal de Acesso */}
      <div className="relative z-10 w-full max-w-[460px]">
        {onBackToLanding && (
          <div className="mb-3 flex justify-center sm:justify-start">
            <button
              type="button"
              onClick={onBackToLanding}
              className="px-3.5 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/15 text-xs font-bold text-white/85 hover:text-white inline-flex items-center gap-2 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5 text-[#ED101C]" />
              <span>Voltar ao Site Principal</span>
            </button>
          </div>
        )}

        <div className="cta-emergency-border rounded-3xl p-[1.5px] shadow-[0_24px_75px_rgba(0,0,0,0.92),0_0_40px_rgba(237,16,28,0.22)]">
          <div className="cta-emergency-border-ring rounded-3xl" aria-hidden="true" />

          <div className="relative z-10 bg-[#0B0C11]/95 backdrop-blur-xl rounded-[calc(1.5rem-1.5px)] p-6 sm:p-8 space-y-5">
            {/* Cabeçalho Oficial BLACK */}
            <div className="flex flex-col items-center text-center space-y-2.5">
              <img
                src="/assets/logo-header-sharp.png"
                alt="BLACK Treinamentos - Resgate & APH"
                className="h-14 w-auto object-contain drop-shadow-[0_4px_18px_rgba(237,16,28,0.35)]"
              />
              <div>
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#190609] border border-[#ED101C]/60 text-[#FF5A65] text-[10px] font-mono font-bold uppercase tracking-widest mb-2">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Área Exclusiva do Aluno</span>
                </span>
                <h1 className="font-display font-extrabold text-xl sm:text-2xl text-white">
                  Portal do Aluno — Socorrista APH
                </h1>
              </div>
            </div>

            {/* Alternância Clara: Entrar | Primeiro Acesso */}
            {authMode !== 'recovery' && (
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-[#13151E] border border-white/10">
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('login');
                    setErrorMsg('');
                    setInfoMsg('');
                  }}
                  className={`py-2 px-3 rounded-xl text-xs font-bold transition-all ${
                    authMode === 'login'
                      ? 'bg-[#ED101C] text-white shadow-red-glow-sm'
                      : 'text-white/65 hover:text-white'
                  }`}
                >
                  Já tenho acesso
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('primeiro_acesso');
                    setErrorMsg('');
                    setInfoMsg('');
                  }}
                  className={`py-2 px-3 rounded-xl text-xs font-bold transition-all ${
                    authMode === 'primeiro_acesso'
                      ? 'bg-[#ED101C] text-white shadow-red-glow-sm'
                      : 'text-white/65 hover:text-white'
                  }`}
                >
                  Primeiro Acesso
                </button>
              </div>
            )}

            {authMode === 'login' && (
              <p className="text-[11px] text-white/60 text-center -mt-2 leading-relaxed">
                Acabou de ser matriculado pelo professor? Clique em{' '}
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('primeiro_acesso');
                    setErrorMsg('');
                    setInfoMsg('');
                  }}
                  className="text-[#FF6B74] hover:text-white font-bold underline"
                >
                  Primeiro Acesso
                </button>{' '}
                acima para criar sua senha.
              </p>
            )}

            {/* Formulário de Login / Primeiro Acesso / Redefinição */}
            <form onSubmit={handleSubmit} className="space-y-3.5">
              {authMode === 'primeiro_acesso' && (
                <div>
                  <label
                    htmlFor="login-fullname"
                    className="block text-xs font-bold uppercase tracking-wider text-white/75 mb-1.5"
                  >
                    Nome Completo da Matrícula
                  </label>
                  <div className="relative">
                    <UserCheck className="w-4 h-4 text-[#ED101C] absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      id="login-fullname"
                      type="text"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Como sairá no Certificado oficial"
                      className="w-full bg-[#06070A] border border-white/15 focus:border-[#ED101C] rounded-xl pl-10 pr-4 py-3 text-sm text-white placeholder:text-white/35 focus:outline-none transition-colors"
                    />
                  </div>
                </div>
              )}

              {authMode !== 'recovery' && (
                <div>
                  <label
                    htmlFor="login-identifier"
                    className="block text-xs font-bold uppercase tracking-wider text-white/75 mb-1.5"
                  >
                    CPF ou E-mail de Matrícula
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-[#ED101C] absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      id="login-identifier"
                      type="text"
                      value={identifier}
                      onChange={(e) => {
                        const val = e.target.value;
                        setIdentifier(/^[\d.\-]+$/.test(val) ? formatCpfInput(val) : val);
                      }}
                      placeholder="000.000.000-00 ou seu@email.com"
                      className="w-full bg-[#06070A] border border-white/15 focus:border-[#ED101C] rounded-xl pl-10 pr-4 py-3 text-sm text-white placeholder:text-white/35 focus:outline-none transition-colors"
                    />
                  </div>
                  {/^[\d.\-]+$/.test(identifier.trim()) &&
                    identifier.replace(/\D/g, '').length === 11 &&
                    (() => {
                      const cpfCheck = validateCpf(identifier);
                      return (
                        <span
                          className={`block text-[11px] mt-1 font-semibold ${
                            cpfCheck.valid ? 'text-emerald-400' : 'text-amber-300'
                          }`}
                        >
                          {cpfCheck.valid
                            ? '✓ CPF válido'
                            : '⚠ Os dígitos verificadores deste CPF parecem incorretos — confira os números.'}
                        </span>
                      );
                    })()}
                </div>
              )}

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="login-password"
                    className="block text-xs font-bold uppercase tracking-wider text-white/75"
                  >
                    {authMode === 'recovery'
                      ? 'Nova Senha'
                      : authMode === 'primeiro_acesso'
                      ? 'Crie sua Senha'
                      : 'Senha de Acesso'}
                  </label>
                  {authMode === 'login' && (
                    <button
                      type="button"
                      onClick={handleResetPasswordClick}
                      className="text-[11px] text-[#FF6B74] hover:text-white hover:underline font-semibold"
                    >
                      Esqueci minha senha
                    </button>
                  )}
                </div>
                <div className="relative">
                  <Lock className="w-4 h-4 text-[#ED101C] absolute left-3.5 top-1/2 -translate-y-1/2 z-10 pointer-events-none" />
                  <input
                    id="login-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={authMode === 'login' ? 'current-password' : 'new-password'}
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={
                      authMode === 'primeiro_acesso' || authMode === 'recovery'
                        ? 'Ex: Black@2027'
                        : 'Digite sua senha'
                    }
                    className="w-full bg-[#06070A] border border-white/15 focus:border-[#ED101C] rounded-xl pl-10 pr-12 py-3 text-sm text-white placeholder:text-white/35 focus:outline-none transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 z-10 p-1.5 rounded-lg bg-[#161923] hover:bg-[#ED101C]/25 border border-white/20 text-white/90 hover:text-white transition-colors"
                    aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                    title={showPassword ? 'Ocultar senha' : 'Ver senha'}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                {(() => {
                  const { checks } = validateStrongPassword(password);
                  if (authMode === 'login' && !password) return null;
                  return (
                    <div className="flex flex-wrap gap-1.5 mt-2">
                      {[
                        { ok: checks.minLength, label: 'Mín. 6 dígitos' },
                        { ok: checks.hasUppercase, label: '1 maiúscula' },
                        { ok: checks.hasSpecial, label: '1 caractere especial' },
                      ].map((item) => (
                        <span
                          key={item.label}
                          className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-bold border transition-colors ${
                            item.ok
                              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                              : 'bg-white/[0.04] border-white/10 text-white/55'
                          }`}
                        >
                          {item.ok ? '✓ ' : '• '}
                          {item.label}
                        </span>
                      ))}
                    </div>
                  );
                })()}
              </div>

              {(authMode === 'primeiro_acesso' || authMode === 'recovery') && (
                <div>
                  <label
                    htmlFor="login-confirm-password"
                    className="block text-xs font-bold uppercase tracking-wider text-white/75 mb-1.5"
                  >
                    Confirmar Senha
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-[#ED101C] absolute left-3.5 top-1/2 -translate-y-1/2 z-10 pointer-events-none" />
                    <input
                      id="login-confirm-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      minLength={6}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Repita a senha (mín. 6 dígitos)"
                      className="w-full bg-[#06070A] border border-white/15 focus:border-[#ED101C] rounded-xl pl-10 pr-12 py-3 text-sm text-white placeholder:text-white/35 focus:outline-none transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 z-10 p-1.5 rounded-lg bg-[#161923] hover:bg-[#ED101C]/25 border border-white/20 text-white/90 hover:text-white transition-colors"
                      aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              )}

              {authMode === 'login' && (
                <label className="flex items-center gap-2 text-xs text-white/70 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    className="w-4 h-4 rounded accent-[#ED101C]"
                  />
                  <span>Manter meu acesso conectado neste dispositivo</span>
                </label>
              )}

              {errorMsg && (
                <div className="p-3 rounded-xl bg-[#1D090D] border border-[#ED101C]/55 text-[#FF9CA3] text-xs font-semibold">
                  {errorMsg}
                </div>
              )}

              {infoMsg && (
                <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/40 text-emerald-200 text-xs font-semibold flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <span>{infoMsg}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="btn-magnetic cta-btn-shimmer w-full py-3.5 px-5 rounded-xl bg-[#ED101C] hover:bg-[#C80B15] text-white font-extrabold text-sm inline-flex items-center justify-center gap-2 shadow-[0_0_24px_rgba(237,16,28,0.45)] disabled:opacity-60 transition-colors"
              >
                <span>
                  {loading
                    ? 'Validando acesso...'
                    : authMode === 'recovery'
                    ? 'Salvar Nova Senha'
                    : authMode === 'primeiro_acesso'
                    ? 'Ativar Matrícula e Entrar'
                    : 'Entrar no Portal do Aluno'}
                </span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>

            {/* Acesso Rápido para Demonstração */}
            <div className="space-y-2 pt-1">
              <div className="flex items-center gap-3 text-[10px] font-mono text-white/40 uppercase tracking-wider">
                <span className="h-px flex-1 bg-white/10" />
                <span>Prévia Visual Local (Sem Dados Reais)</span>
                <span className="h-px flex-1 bg-white/10" />
              </div>

              <button
                type="button"
                onClick={handleDemoAccess}
                className="w-full py-2.5 px-4 rounded-xl bg-white/[0.04] hover:bg-white/[0.09] border border-white/15 hover:border-[#ED101C]/60 text-white text-xs font-bold inline-flex items-center justify-center gap-2 transition-all"
              >
                <Sparkles className="w-4 h-4 text-[#ED101C]" />
                <span>Entrar como Aluno Demonstrativo (Offline)</span>
              </button>
              <p className="text-[10.5px] text-white/45 text-center leading-snug">
                Para ver as apostilas e aulas reais do Supabase, use <strong className="text-white/75">Já tenho acesso</strong> ou <strong className="text-white/75">Primeiro Acesso</strong> acima.
              </p>
            </div>

            {/* Rodapé Informativo para o Aluno: Matrícula + Suporte Oficial (zero jargão técnico!) */}
            <div className="pt-3 border-t border-white/10 flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px] text-white/60">
              <a
                href={getWhatsAppUrl(
                  'Olá! Ainda não sou aluno da BLACK Treinamentos e quero fazer minha inscrição na Turma de Socorrista APH (200h).'
                )}
                target="_blank"
                rel="noopener noreferrer"
                className="text-white/75 hover:text-white transition-colors font-semibold"
              >
                Ainda não é aluno? <strong className="text-[#FF5A65]">Fazer Matrícula →</strong>
              </a>
              <a
                href={getWhatsAppUrl(
                  'Olá! Preciso de ajuda da Secretaria para acessar o Portal do Aluno BLACK Treinamentos.'
                )}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-white/80 hover:text-white font-semibold"
              >
                <Phone className="w-3.5 h-3.5 text-[#ED101C]" />
                <span>Secretaria {BRAND_CONFIG.whatsappDisplay}</span>
              </a>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
