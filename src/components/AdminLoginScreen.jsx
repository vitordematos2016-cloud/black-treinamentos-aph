import React, { useState, useEffect } from 'react';
import {
  Lock,
  Mail,
  Eye,
  EyeOff,
  ArrowLeft,
  ArrowRight,
  ShieldCheck,
  CheckCircle2,
  KeyRound,
} from 'lucide-react';
import {
  signInAdminWithSupabase,
  signUpAdminWithSupabase,
  requestSupabasePasswordReset,
  updateSupabasePassword,
  subscribeSupabaseAuthChanges,
} from '../services/supabaseAuthService';
import { validateStrongPassword } from '../services/lmsContentService';

export default function AdminLoginScreen({ onLoginSuccess, onBackToLanding }) {
  const [authMode, setAuthMode] = useState('login'); // 'login' | 'primeiro_acesso' | 'recovery'
  const [email, setEmail] = useState('vitordematos2016@gmail.com');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [infoMsg, setInfoMsg] = useState('');

  useEffect(() => {
    const searchParams = new URLSearchParams(window.location.search);
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const authErr = searchParams.get('error_description') || hashParams.get('error_description') || searchParams.get('error') || hashParams.get('error');
    if (authErr) {
      setErrorMsg('O link de confirmação ou recuperação expirou. Solicite um novo link abaixo.');
      const cleanUrl = new URL(window.location.href);
      ['error', 'error_code', 'error_description'].forEach((k) => cleanUrl.searchParams.delete(k));
      cleanUrl.hash = '';
      window.history.replaceState(window.history.state || {}, '', cleanUrl.toString());
    }
    return subscribeSupabaseAuthChanges(({ event }) => {
      if (event === 'PASSWORD_RECOVERY') {
        setAuthMode('recovery');
        setErrorMsg('');
        setInfoMsg('Link validado! Defina abaixo sua nova senha de administrador.');
      }
    });
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    setInfoMsg('');

    if (authMode === 'recovery') {
      const check = validateStrongPassword(password);
      if (!check.valid) {
        setErrorMsg(check.error);
        return;
      }
      if (password !== confirmPassword) {
        setErrorMsg('As senhas digitadas não conferem.');
        return;
      }
      setLoading(true);
      const res = await updateSupabasePassword(password);
      setLoading(false);
      if (!res.ok) {
        setErrorMsg(res.error);
        return;
      }
      setInfoMsg('Senha atualizada com sucesso! Entrando no painel...');
      onLoginSuccess?.();
      return;
    }

    if (authMode === 'primeiro_acesso') {
      const check = validateStrongPassword(password);
      if (!check.valid) {
        setErrorMsg(check.error);
        return;
      }
      if (password !== confirmPassword) {
        setErrorMsg('As senhas digitadas não conferem.');
        return;
      }
      setLoading(true);
      const res = await signUpAdminWithSupabase({ email, password });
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
      onLoginSuccess?.(res.profile);
      return;
    }

    setLoading(true);
    const res = await signInAdminWithSupabase({ email, password });
    setLoading(false);
    if (!res.ok) {
      setErrorMsg(res.error);
      return;
    }
    onLoginSuccess?.(res.profile);
  };

  const handleResetPassword = async () => {
    setErrorMsg('');
    setInfoMsg('');
    if (!email.trim() || !email.includes('@')) {
      setErrorMsg('Digite o e-mail de administrador acima antes de solicitar a redefinição.');
      return;
    }
    setLoading(true);
    const res = await requestSupabasePasswordReset({ email, view: 'admin' });
    setLoading(false);
    if (!res.ok) {
      setErrorMsg(res.error);
      return;
    }
    setInfoMsg(`Enviamos um link de redefinição de senha para ${res.email}. Verifique sua caixa de entrada.`);
  };

  return (
    <div className="relative min-h-screen bg-[#050505] text-white flex items-center justify-center px-4 py-10 pb-20 overflow-hidden">
      <div className="pointer-events-none absolute -top-12 -left-16 w-64 h-64 opacity-85 z-0" aria-hidden="true">
        <div className="w-5 h-72 bg-gradient-to-b from-[#ED101C] via-[#ED101C]/70 to-transparent rotate-[32deg] transform origin-top-left shadow-[0_0_28px_#ED101C]" />
        <div className="w-2 h-64 bg-gradient-to-b from-[#ED101C]/85 to-transparent rotate-[32deg] transform origin-top-left translate-x-7 -translate-y-64" />
      </div>

      <div className="pointer-events-none absolute inset-0 z-0" aria-hidden="true">
        <img
          src="/assets/hero-bg-socorristas.jpg"
          alt=""
          className="w-full h-full object-cover opacity-20 blur-[2px] scale-105"
        />
        <div className="absolute inset-0 bg-gradient-to-b from-[#050505]/90 via-[#050505]/80 to-[#050505]" />
      </div>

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
            <div className="flex flex-col items-center text-center space-y-2.5">
              <img
                src="/assets/logo-header-sharp.png"
                alt="BLACK Treinamentos - Resgate & APH"
                className="h-14 w-auto object-contain drop-shadow-[0_4px_18px_rgba(237,16,28,0.35)]"
              />
              <div>
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#190609] border border-[#ED101C]/60 text-[#FF5A65] text-[10px] font-mono font-bold uppercase tracking-widest mb-2">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Acesso Restrito • Diretoria & Coordenação</span>
                </span>
                <h1 className="font-display font-extrabold text-xl sm:text-2xl text-white">
                  Painel Administrativo BLACK
                </h1>
                <p className="text-xs text-white/60 mt-1">
                  Autenticação criptografada via Supabase Auth com RLS por perfil.
                </p>
              </div>
            </div>

            {authMode !== 'recovery' && (
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-[#13151E] border border-white/10">
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('login');
                    setErrorMsg('');
                  }}
                  className={`py-2 px-3 rounded-xl text-xs font-bold transition-all ${
                    authMode === 'login'
                      ? 'bg-[#ED101C] text-white shadow-red-glow-sm'
                      : 'text-white/65 hover:text-white'
                  }`}
                >
                  Entrar no Admin
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('primeiro_acesso');
                    setErrorMsg('');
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

            <form onSubmit={handleSubmit} className="space-y-3.5">
              {authMode !== 'recovery' && (
                <div>
                  <label
                    htmlFor="admin-login-email"
                    className="block text-xs font-bold uppercase tracking-wider text-white/75 mb-1.5"
                  >
                    E-mail do Administrador
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-[#ED101C] absolute left-3.5 top-1/2 -translate-y-1/2 z-10 pointer-events-none" />
                    <input
                      id="admin-login-email"
                      type="email"
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="seu@email.com"
                      required
                      className="w-full bg-[#06070A] border border-white/15 focus:border-[#ED101C] rounded-xl pl-10 pr-4 py-3 text-sm text-white placeholder:text-white/35 focus:outline-none transition-colors"
                    />
                  </div>
                </div>
              )}

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="admin-login-password"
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
                      onClick={handleResetPassword}
                      className="text-[11px] text-[#FF6B74] hover:text-white hover:underline font-semibold inline-flex items-center gap-1"
                    >
                      <KeyRound className="w-3 h-3" />
                      <span>Esqueci minha senha</span>
                    </button>
                  )}
                </div>
                <div className="relative">
                  <Lock className="w-4 h-4 text-[#ED101C] absolute left-3.5 top-1/2 -translate-y-1/2 z-10 pointer-events-none" />
                  <input
                    id="admin-login-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={authMode === 'login' ? 'current-password' : 'new-password'}
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={authMode === 'login' ? 'Digite sua senha' : 'Ex: Black@2027'}
                    required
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
              </div>

              {(authMode === 'primeiro_acesso' || authMode === 'recovery') && (
                <div>
                  <label
                    htmlFor="admin-confirm-password"
                    className="block text-xs font-bold uppercase tracking-wider text-white/75 mb-1.5"
                  >
                    Confirmar Senha
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-[#ED101C] absolute left-3.5 top-1/2 -translate-y-1/2 z-10 pointer-events-none" />
                    <input
                      id="admin-confirm-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      minLength={6}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Repita a senha"
                      required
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
                    ? 'Validando no Supabase...'
                    : authMode === 'recovery'
                    ? 'Salvar Nova Senha e Entrar'
                    : authMode === 'primeiro_acesso'
                    ? 'Criar Senha de Admin e Entrar'
                    : 'Entrar no Painel Admin'}
                </span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
